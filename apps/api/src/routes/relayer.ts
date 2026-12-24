import express, {
  type NextFunction,
  type Request,
  type Response,
  type Router,
} from "express";
import { config } from "../config.js";
import {
  createRateLimiter,
  type RateLimitStore,
} from "../middleware/rate-limit.js";
import type { MatchingEngine } from "../services/matching-engine.js";
import {
  validateRelayerPayload,
  type RelayerPolicyResult,
} from "../services/relayer-policy.js";
import type { StellarClient } from "../services/stellar-client.js";

interface RelayerRequest extends Request {
  relayerPolicy?: Extract<RelayerPolicyResult, { ok: true }>;
}

export function createRelayerRouter(
  stellar: StellarClient,
  engine: MatchingEngine,
  rateLimitStore?: RateLimitStore,
): Router {
  const router = express.Router();
  const relayerIpLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 12,
    message: "Too many relayer requests. Try again shortly.",
    keyPrefix: "smart-account-relayer-ip",
    store: rateLimitStore,
  });
  const relayerAccountLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 6,
    message: "This smart account has reached its sponsored transaction limit.",
    keyPrefix: "smart-account-relayer-account",
    store: rateLimitStore,
    keyFromRequest: (req) =>
      (req as RelayerRequest).relayerPolicy?.identity ?? "invalid",
  });
  const relayerGlobalLimiter = createRateLimiter({
    windowMs: 60 * 60 * 1000,
    max: 120,
    message:
      "The shared smart-account sponsorship quota is temporarily exhausted.",
    keyPrefix: "smart-account-relayer-global",
    store: rateLimitStore,
    keyFromRequest: () => "shared",
  });
  const deploymentLimiter = createRateLimiter({
    windowMs: 60 * 60 * 1000,
    max: 60,
    message:
      "The shared smart-account deployment quota is temporarily exhausted.",
    keyPrefix: "smart-account-relayer-deployments",
    store: rateLimitStore,
    keyFromRequest: () => "shared",
  });

  router.post(
    "/",
    (_req, res, next) => {
      if (config.relayerEnabled) {
        next();
        return;
      }
      res.status(503).json({
        success: false,
        error: "Smart-account relayer is disabled",
        errorCode: "UNAUTHORIZED",
      });
    },
    relayerIpLimiter,
    (req: RelayerRequest, res: Response, next: NextFunction) => {
      const func = typeof req.body?.func === "string" ? req.body.func : null;
      const auth = Array.isArray(req.body?.auth)
        ? (req.body.auth as unknown[])
        : null;
      if (!func || !auth || !auth.every((entry) => typeof entry === "string")) {
        res.status(400).json({
          success: false,
          error: "Expected a D5 smart-account { func, auth } payload",
          errorCode: "INVALID_PARAMS",
        });
        return;
      }

      const policy = validateRelayerPayload(func, auth as string[], engine);
      if (!policy.ok) {
        res.status(403).json({
          success: false,
          error: policy.message,
          errorCode: "UNAUTHORIZED",
        });
        return;
      }
      req.relayerPolicy = policy;
      next();
    },
    (req: RelayerRequest, res: Response, next: NextFunction) => {
      const policy = req.relayerPolicy;
      if (!policy) {
        res.status(400).json({
          success: false,
          error: "Invalid relayer request",
          errorCode: "INVALID_PARAMS",
        });
        return;
      }
      const accountOrDeploymentLimiter =
        policy.kind === "deployment"
          ? deploymentLimiter
          : relayerAccountLimiter;
      accountOrDeploymentLimiter(req, res, (err?: unknown) => {
        if (err) {
          next(err);
          return;
        }
        relayerGlobalLimiter(req, res, next);
      });
    },
    async (req: RelayerRequest, res: Response) => {
      const policy = req.relayerPolicy;
      if (!policy) {
        res.status(400).json({
          success: false,
          error: "Invalid relayer request",
          errorCode: "INVALID_PARAMS",
        });
        return;
      }

      const confirmed = await stellar.submitRelayerFuncAuth(
        policy.func.toXdr("base64"),
        policy.auth.map((entry) => entry.toXdr("base64")),
      );
      if (!confirmed) {
        res.status(502).json({
          success: false,
          error: "Relayer submission failed",
          errorCode: "ONCHAIN_FAILED",
        });
        return;
      }
      res.json({ success: true, hash: confirmed.hash, status: "SUCCESS" });
    },
  );

  return router;
}
