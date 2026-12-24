import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { config } from "../config.js";
import { MatchingEngine } from "./matching-engine.js";
import { validateRelayerPayload } from "./relayer-policy.js";

function createSmartAccountEngine(): {
  engine: MatchingEngine;
  account: string;
} {
  const engine = new MatchingEngine();
  const account = StrKey.encodeContract(new Uint8Array(32).fill(1));
  engine.ensureUser({
    userId: "usr_relayer_test",
    username: "relayer_test",
    stellarAddress: account,
    accountKind: "smart-account",
  });
  return { engine, account };
}

function invokeHostFunction(
  contractId: string,
  method: string,
): xdr.HostFunction {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contractId).toScAddress(),
      functionName: method,
      args: [],
    }),
  );
}

function addressAuthEntry(
  accountId: string,
  authorizedFunction: xdr.SorobanAuthorizedFunction,
) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(accountId).toScAddress(),
        nonce: 1n,
        signatureExpirationLedger: 999_999,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: authorizedFunction,
      subInvocations: [],
    }),
  });
}

function invokeAuthEntry(accountId: string, hostFunction: xdr.HostFunction) {
  assert.equal(hostFunction.type, "hostFunctionTypeInvokeContract");
  return addressAuthEntry(
    accountId,
    xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      hostFunction.invokeContract,
    ),
  );
}

function sharedDeployerAddress(): string {
  const seed = crypto
    .createHash("sha256")
    .update("openzeppelin-smart-account-kit")
    .digest();
  return Keypair.fromRawEd25519Seed(seed).publicKey();
}

function createAccountHostFunction(
  wasmHash = config.smartAccountWasmHash,
): xdr.HostFunction {
  const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: Address.fromString(sharedDeployerAddress()).toScAddress(),
      salt: new Uint8Array(32).fill(2),
    }),
  );
  const createArgs = new xdr.CreateContractArgsV2({
    contractIdPreimage: preimage,
    executable: xdr.ContractExecutable.contractExecutableWasm(wasmHash),
    constructorArgs: [],
  });
  return xdr.HostFunction.hostFunctionTypeCreateContractV2(createArgs);
}

function deploymentAuthEntry(hostFunction: xdr.HostFunction) {
  assert.equal(hostFunction.type, "hostFunctionTypeCreateContractV2");
  return addressAuthEntry(
    sharedDeployerAddress(),
    xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
      hostFunction.createContractV2,
    ),
  );
}

function validate(
  engine: MatchingEngine,
  hostFunction: xdr.HostFunction,
  entries: xdr.SorobanAuthorizationEntry[],
) {
  return validateRelayerPayload(
    hostFunction.toXdr("base64"),
    entries.map((entry) => entry.toXdr("base64")),
    engine,
  );
}

describe("smart-account relayer policy", () => {
  it("allows a bound smart account to call itself", () => {
    const { engine, account } = createSmartAccountEngine();
    const hostFunction = invokeHostFunction(account, "batch_add_signer");
    const result = validate(engine, hostFunction, [
      invokeAuthEntry(account, hostFunction),
    ]);

    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.identity, account);
  });

  it("allows only user-facing D5Vault calls with a bound account authorization", () => {
    const { engine, account } = createSmartAccountEngine();
    const allowed = invokeHostFunction(config.vaultContractId, "deposit");
    const rejected = invokeHostFunction(config.vaultContractId, "initialize");

    assert.equal(
      validate(engine, allowed, [invokeAuthEntry(account, allowed)]).ok,
      true,
    );
    const result = validate(engine, rejected, [
      invokeAuthEntry(account, rejected),
    ]);
    assert.equal(result.ok, false);
  });

  it("rejects extra authorizations on a sponsored call", () => {
    const { engine, account } = createSmartAccountEngine();
    const hostFunction = invokeHostFunction(config.vaultContractId, "deposit");
    const auth = invokeAuthEntry(account, hostFunction);

    assert.equal(validate(engine, hostFunction, [auth, auth]).ok, false);
  });

  it("rejects calls to unrelated contract addresses even with a smart-account signature", () => {
    const { engine, account } = createSmartAccountEngine();
    const unrelated = StrKey.encodeContract(new Uint8Array(32).fill(3));
    const hostFunction = invokeHostFunction(unrelated, "transfer");

    assert.equal(
      validate(engine, hostFunction, [invokeAuthEntry(account, hostFunction)])
        .ok,
      false,
    );
  });

  it("allows only the configured smart-account WASM through the shared deployer", () => {
    const { engine } = createSmartAccountEngine();
    const allowed = createAccountHostFunction();
    const rejected = createAccountHostFunction("a".repeat(64));

    assert.equal(
      validate(engine, allowed, [deploymentAuthEntry(allowed)]).ok,
      true,
    );
    assert.equal(
      validate(engine, rejected, [deploymentAuthEntry(rejected)]).ok,
      false,
    );
  });

  it("rejects invalid XDR and oversized authorization arrays", () => {
    const { engine } = createSmartAccountEngine();
    const hostFunction = invokeHostFunction(config.vaultContractId, "deposit");
    const tooManyAuthEntries = Array.from({ length: 9 }, () => "AAAA");

    assert.equal(validateRelayerPayload("not-base64", [], engine).ok, false);
    assert.equal(
      validateRelayerPayload(
        hostFunction.toXdr("base64"),
        tooManyAuthEntries,
        engine,
      ).ok,
      false,
    );
  });
});
