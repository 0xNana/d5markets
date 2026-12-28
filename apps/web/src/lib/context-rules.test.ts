import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  contextRuleCallContractTarget,
  contextRuleHasSigners,
  sameExternalSigner,
} from "./context-rules";

const vault = "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6";
const passkeySigner = {
  tag: "External",
  values: ["CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F", new Uint8Array([4, 5, 6])],
};

describe("smart-account context rule matching", () => {
  it("reads CallContract targets from both kit object and native array shapes", () => {
    assert.equal(
      contextRuleCallContractTarget({
        context_type: { tag: "CallContract", values: [vault] },
      }),
      vault,
    );
    assert.equal(
      contextRuleCallContractTarget({
        context_type: ["CallContract", vault],
      }),
      vault,
    );
  });

  it("matches an installed rule even when signer bytes are a plain array", () => {
    const wanted = {
      tag: "External",
      values: [passkeySigner.values[0], [4, 5, 6]],
    };
    assert.equal(sameExternalSigner(passkeySigner, wanted), true);
    assert.equal(
      contextRuleHasSigners(
        {
          context_type: ["CallContract", vault],
          signers: [wanted],
        },
        vault,
        [passkeySigner],
      ),
      true,
    );
  });
});
