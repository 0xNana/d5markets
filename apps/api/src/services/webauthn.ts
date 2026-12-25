import crypto from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { config } from "../config.js";

const CHALLENGE_TTL_MS = 5 * 60_000;
const WEBAUTHN_BROWSER_TIMEOUT_MS = 120_000;

interface ChallengeRecord {
  challenge: string;
  kind: "registration" | "authentication" | "smart-account-recovery";
  username?: string;
  contractId?: string;
  credentialIds?: string[];
  expiresAtMs: number;
}

export interface StoredPasskey {
  credential: WebAuthnCredential;
  userId: string;
  walletProvenance?: StoredWalletBirthProvenance;
}

export interface StoredWalletBirthProvenance {
  contractId: string;
  birthWasmHash: string;
  creationTransactionHash: string;
  creationLedger: number;
  birthConstructorArgsHash: string;
}

export class UnknownPasskeyCredentialError extends Error {
  constructor() {
    super("This passkey isn't registered with this D5Markets API.");
    this.name = "UnknownPasskeyCredentialError";
  }
}

function normalizeCredentialId(credentialId: string): string {
  return credentialId.trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export class WebAuthnService {
  private readonly challenges = new Map<string, ChallengeRecord>();
  private readonly credentials = new Map<string, StoredPasskey>();
  private persistHook: (() => void) | null = null;

  setPersistHook(hook: (() => void) | null): void {
    this.persistHook = hook;
  }

  loadCredentials(stored: StoredPasskey[]): void {
    this.credentials.clear();
    for (const entry of stored) {
      const credentialId = normalizeCredentialId(entry.credential.id);
      this.credentials.set(credentialId, {
        userId: entry.userId,
        ...(entry.walletProvenance
          ? { walletProvenance: { ...entry.walletProvenance } }
          : {}),
        credential: {
          ...entry.credential,
          id: credentialId,
          publicKey: new Uint8Array(entry.credential.publicKey),
        },
      });
    }
  }

  dumpCredentials(): StoredPasskey[] {
    return Array.from(this.credentials.values()).map((entry) => ({
      userId: entry.userId,
      ...(entry.walletProvenance
        ? { walletProvenance: { ...entry.walletProvenance } }
        : {}),
      credential: {
        ...entry.credential,
        publicKey: new Uint8Array(entry.credential.publicKey),
      },
    }));
  }

  getCredential(credentialId: string): StoredPasskey | undefined {
    return this.credentials.get(normalizeCredentialId(credentialId));
  }

  getWalletProvenance(userId: string, credentialId: string): StoredWalletBirthProvenance | null {
    const stored = this.credentials.get(normalizeCredentialId(credentialId));
    if (stored?.userId !== userId || !stored.walletProvenance) return null;
    return { ...stored.walletProvenance };
  }

  saveWalletProvenance(
    userId: string,
    credentialId: string,
    provenance: StoredWalletBirthProvenance,
  ): void {
    const normalizedId = normalizeCredentialId(credentialId);
    const stored = this.credentials.get(normalizedId);
    if (!stored || stored.userId !== userId) {
      throw new Error("Cannot save wallet provenance for an unowned passkey credential.");
    }
    this.credentials.set(normalizedId, {
      ...stored,
      walletProvenance: { ...provenance },
    });
    this.persistHook?.();
  }

  saveCredential(userId: string, credential: WebAuthnCredential): void {
    const credentialId = normalizeCredentialId(credential.id);
    this.credentials.set(credentialId, {
      credential: { ...credential, id: credentialId },
      userId,
    });
    this.persistHook?.();
  }

  updateCounter(credentialId: string, counter: number): void {
    const stored = this.credentials.get(normalizeCredentialId(credentialId));
    if (stored) stored.credential.counter = counter;
    this.persistHook?.();
  }

  async createRegistrationOptions(username: string): Promise<{
    challenge_id: string;
    options: Awaited<ReturnType<typeof generateRegistrationOptions>>;
  }> {
    this.gcChallenges();
    const options = await generateRegistrationOptions({
      rpName: config.webauthnRpName,
      rpID: config.webauthnRpId,
      userName: username,
      userDisplayName: username,
      userID: crypto.randomBytes(16),
      attestationType: "none",
      timeout: WEBAUTHN_BROWSER_TIMEOUT_MS,
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred",
      },
      supportedAlgorithmIDs: [-7, -257],
    });
    const challengeId = this.storeChallenge({
      challenge: options.challenge,
      kind: "registration",
      username,
    });
    return { challenge_id: challengeId, options };
  }

  async verifyRegistration(params: {
    challengeId: string;
    response: RegistrationResponseJSON;
  }): Promise<WebAuthnCredential> {
    const challenge = this.consumeChallenge(params.challengeId, "registration");
    const verification = await verifyRegistrationResponse({
      response: params.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.webauthnOrigins,
      expectedRPID: config.webauthnRpId,
      requireUserVerification: false,
    });
    if (!verification.verified || !verification.registrationInfo) {
      throw new Error("Passkey registration could not be verified");
    }
    return verification.registrationInfo.credential;
  }

  async createAuthenticationOptions(credentialId?: string): Promise<{
    challenge_id: string;
    options: Awaited<ReturnType<typeof generateAuthenticationOptions>>;
  }> {
    this.gcChallenges();
    const stored = credentialId
      ? this.credentials.get(normalizeCredentialId(credentialId))
      : undefined;
    if (credentialId && !stored) throw new UnknownPasskeyCredentialError();
    const options = await generateAuthenticationOptions({
      rpID: config.webauthnRpId,
      timeout: WEBAUTHN_BROWSER_TIMEOUT_MS,
      userVerification: "preferred",
      allowCredentials: stored
        ? [
            {
              id: stored.credential.id,
              transports: stored.credential.transports as AuthenticatorTransportFuture[] | undefined,
            },
          ]
        : undefined,
    });
    const challengeId = this.storeChallenge({
      challenge: options.challenge,
      kind: "authentication",
    });
    return { challenge_id: challengeId, options };
  }

  async createSmartAccountRecoveryOptions(params: {
    contractId: string;
    credentialIds: string[];
    credentialId?: string;
  }): Promise<{
    challenge_id: string;
    options: Awaited<ReturnType<typeof generateAuthenticationOptions>>;
  }> {
    this.gcChallenges();
    const requestedCredentialId = params.credentialId
      ? normalizeCredentialId(params.credentialId)
      : undefined;
    const availableCredentialIds = Array.from(
      new Set(params.credentialIds.map(normalizeCredentialId).filter(Boolean)),
    );
    const credentialIds = requestedCredentialId
      ? availableCredentialIds.filter((id) => id === requestedCredentialId)
      : availableCredentialIds;
    if (credentialIds.length === 0) {
      throw new Error("This smart account has no matching recoverable passkey signer.");
    }
    const options = await generateAuthenticationOptions({
      rpID: config.webauthnRpId,
      timeout: WEBAUTHN_BROWSER_TIMEOUT_MS,
      userVerification: "preferred",
      allowCredentials: credentialIds.map((id) => ({ id })),
    });
    const challengeId = this.storeChallenge({
      challenge: options.challenge,
      kind: "smart-account-recovery",
      contractId: params.contractId,
      credentialIds,
    });
    return { challenge_id: challengeId, options };
  }

  async verifySmartAccountRecovery(params: {
    challengeId: string;
    contractId: string;
    response: AuthenticationResponseJSON;
    signers: Array<{ credentialId: string; publicKey: Uint8Array }>;
  }): Promise<{ credentialId: string; publicKey: Uint8Array; counter: number }> {
    const challenge = this.consumeChallenge(
      params.challengeId,
      "smart-account-recovery",
    );
    const credentialId = normalizeCredentialId(params.response.id);
    const rawId = normalizeCredentialId(params.response.rawId);
    if (
      challenge.contractId !== params.contractId ||
      credentialId !== rawId ||
      (challenge.credentialIds && !challenge.credentialIds.includes(credentialId))
    ) {
      throw new Error("Passkey recovery challenge does not match this smart account.");
    }

    const matchingSigners = params.signers.filter(
      (signer) => normalizeCredentialId(signer.credentialId) === credentialId,
    );
    if (matchingSigners.length !== 1) {
      throw new Error("This passkey is not uniquely linked to the smart account.");
    }
    const signer = matchingSigners[0]!;
    if (signer.publicKey.length !== 65 || signer.publicKey[0] !== 0x04) {
      throw new Error("The smart account passkey signer is malformed.");
    }
    const verification = await verifyAuthenticationResponse({
      response: params.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.webauthnOrigins,
      expectedRPID: config.webauthnRpId,
      credential: {
        id: credentialId,
        publicKey: new Uint8Array(signer.publicKey),
        counter: 0,
      },
      requireUserVerification: false,
    });
    if (!verification.verified) {
      throw new Error("This passkey could not be verified for the smart account.");
    }
    return {
      credentialId,
      publicKey: new Uint8Array(signer.publicKey),
      counter: verification.authenticationInfo.newCounter,
    };
  }

  async verifyAuthentication(params: {
    challengeId: string;
    response: AuthenticationResponseJSON;
  }): Promise<{ userId: string; credentialId: string }> {
    const challenge = this.consumeChallenge(params.challengeId, "authentication");
    const stored =
      this.credentials.get(normalizeCredentialId(params.response.id)) ??
      this.credentials.get(normalizeCredentialId(params.response.rawId));
    if (!stored) {
      throw new UnknownPasskeyCredentialError();
    }
    const verification = await verifyAuthenticationResponse({
      response: params.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.webauthnOrigins,
      expectedRPID: config.webauthnRpId,
      credential: stored.credential,
      requireUserVerification: false,
    });
    if (!verification.verified) {
      throw new Error("Passkey assertion could not be verified");
    }
    this.updateCounter(stored.credential.id, verification.authenticationInfo.newCounter);
    return { userId: stored.userId, credentialId: stored.credential.id };
  }

  private storeChallenge(record: Omit<ChallengeRecord, "expiresAtMs">): string {
    const challengeId = `chal_${crypto.randomBytes(16).toString("hex")}`;
    this.challenges.set(challengeId, {
      ...record,
      expiresAtMs: Date.now() + CHALLENGE_TTL_MS,
    });
    return challengeId;
  }

  private consumeChallenge(
    challengeId: string,
    kind: ChallengeRecord["kind"],
  ): ChallengeRecord {
    this.gcChallenges();
    const record = this.challenges.get(challengeId);
    this.challenges.delete(challengeId);
    if (!record || record.kind !== kind || record.expiresAtMs < Date.now()) {
      throw new Error("Passkey challenge is missing or expired");
    }
    return record;
  }

  private gcChallenges(): void {
    const now = Date.now();
    for (const [id, record] of this.challenges) {
      if (record.expiresAtMs < now) this.challenges.delete(id);
    }
  }
}
