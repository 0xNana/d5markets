import { Address, Keypair, xdr } from "@stellar/stellar-sdk";
import crypto from "node:crypto";
import { config } from "../config.js";
import type { MatchingEngine } from "./matching-engine.js";

const MAX_FUNCTION_XDR_CHARS = 24_000;
const MAX_AUTH_ENTRIES = 1;
const MAX_AUTH_ENTRY_XDR_CHARS = 12_000;
const MAX_TOTAL_AUTH_XDR_CHARS = 48_000;
const USER_AUTHORIZED_VAULT_METHODS = new Set(["deposit", "withdraw"]);
const USER_AUTHORIZED_USDC_METHODS = new Set(["transfer"]);

export type RelayerPolicyResult =
  | {
      ok: true;
      kind: "deployment";
      identity: string;
      func: xdr.HostFunction;
      auth: xdr.SorobanAuthorizationEntry[];
    }
  | {
      ok: true;
      kind: "account";
      identity: string;
      func: xdr.HostFunction;
      auth: xdr.SorobanAuthorizationEntry[];
    }
  | { ok: false; message: string };

/** Allow only D5 smart-account deployments and calls authorized by a bound D5 smart account. */
export function validateRelayerPayload(
  funcB64: string,
  authB64: string[],
  engine: MatchingEngine,
): RelayerPolicyResult {
  if (
    funcB64.length === 0 ||
    funcB64.length > MAX_FUNCTION_XDR_CHARS ||
    authB64.length > MAX_AUTH_ENTRIES ||
    authB64.some(
      (entry) => entry.length === 0 || entry.length > MAX_AUTH_ENTRY_XDR_CHARS,
    ) ||
    authB64.reduce((total, entry) => total + entry.length, 0) >
      MAX_TOTAL_AUTH_XDR_CHARS
  ) {
    return {
      ok: false,
      message:
        "Relayer payload is too large or contains too many authorizations",
    };
  }

  let func: xdr.HostFunction;
  let auth: xdr.SorobanAuthorizationEntry[];
  try {
    func = xdr.HostFunction.fromXDR(funcB64, "base64");
    auth = authB64.map((entry) =>
      xdr.SorobanAuthorizationEntry.fromXDR(entry, "base64"),
    );
  } catch {
    return { ok: false, message: "Relayer payload contains invalid XDR" };
  }

  const authAddresses = auth
    .map(relayerAuthAddress)
    .filter((address): address is string => Boolean(address));
  if (auth.length !== 1 || authAddresses.length !== 1) {
    return {
      ok: false,
      message: "Relayer calls require exactly one supported authorization",
    };
  }
  const boundSmartAccounts = new Set(
    Array.from(engine.users.values())
      .filter(
        (user) =>
          user.accountKind === "smart-account" &&
          user.stellarAddress.startsWith("C"),
      )
      .map((user) => user.stellarAddress),
  );

  if (func.type === "hostFunctionTypeCreateContractV2") {
    const deployerAddress = getSharedDeployerAddress();
    const createArgs = func.createContractV2;
    const preimage = createArgs.contractIdPreimage;
    if (
      preimage.type !== "contractIdPreimageFromAddress" ||
      Address.fromScAddress(preimage.fromAddress.address).toString() !==
        deployerAddress ||
      createArgs.executable.type !== "contractExecutableWasm" ||
      createArgs.executable.wasmHash.toString().toLowerCase() !==
        config.smartAccountWasmHash.toLowerCase() ||
      !authAddresses.includes(deployerAddress)
    ) {
      return {
        ok: false,
        message: "Only the configured D5 smart-account deployment is allowed",
      };
    }
    return {
      ok: true,
      kind: "deployment",
      identity: "shared-smart-account-deployer",
      func,
      auth,
    };
  }

  if (func.type !== "hostFunctionTypeInvokeContract") {
    return {
      ok: false,
      message: "This relayer only accepts D5 smart-account calls",
    };
  }

  const invoke = func.invokeContract;
  let target: string;
  try {
    target = Address.fromScAddress(invoke.contractAddress).toString();
  } catch {
    return { ok: false, message: "Relayer target must be a contract address" };
  }
  const method = invoke.functionName.toString();

  if (boundSmartAccounts.has(target) && authAddresses.includes(target)) {
    return { ok: true, kind: "account", identity: target, func, auth };
  }

  const signedBoundAccounts = Array.from(
    new Set(authAddresses.filter((address) => boundSmartAccounts.has(address))),
  );
  if (signedBoundAccounts.length !== 1) {
    return {
      ok: false,
      message:
        "Relayer calls require one authorization from a D5 smart account",
    };
  }

  if (
    target === config.vaultContractId &&
    USER_AUTHORIZED_VAULT_METHODS.has(method)
  ) {
    return {
      ok: true,
      kind: "account",
      identity: signedBoundAccounts[0]!,
      func,
      auth,
    };
  }
  if (
    target === config.usdcSacContractId &&
    USER_AUTHORIZED_USDC_METHODS.has(method)
  ) {
    return {
      ok: true,
      kind: "account",
      identity: signedBoundAccounts[0]!,
      func,
      auth,
    };
  }

  return {
    ok: false,
    message: "Relayer target or method is not enabled for D5 accounts",
  };
}

function relayerAuthAddress(
  entry: xdr.SorobanAuthorizationEntry,
): string | null {
  try {
    const credentials = entry.credentials;
    if (credentials.type === "sorobanCredentialsAddress") {
      return Address.fromScAddress(credentials.address.address).toString();
    }
    if (credentials.type === "sorobanCredentialsAddressV2") {
      return Address.fromScAddress(credentials.addressV2.address).toString();
    }
    if (credentials.type === "sorobanCredentialsAddressWithDelegates") {
      return Address.fromScAddress(
        credentials.addressWithDelegates.addressCredentials.address,
      ).toString();
    }
    return null;
  } catch {
    return null;
  }
}

function getSharedDeployerAddress(): string {
  const seed = crypto
    .createHash("sha256")
    .update("openzeppelin-smart-account-kit")
    .digest();
  return Keypair.fromRawEd25519Seed(seed).publicKey();
}
