import express, { type Router } from "express";
import { config } from "../config.js";
import type { StellarClient } from "../services/stellar-client.js";

export function createRelayerRouter(stellar: StellarClient): Router {
  const router = express.Router();

  router.post("/", async (req, res) => {
    if (!config.relayerEnabled) {
      res.status(503).json({
        success: false,
        error: "Smart-account relayer is disabled",
        errorCode: "UNAUTHORIZED",
      });
      return;
    }
    const func = typeof req.body?.func === "string" ? req.body.func : null;
    const auth = Array.isArray(req.body?.auth) ? (req.body.auth as unknown[]) : null;
    const xdr = typeof req.body?.xdr === "string" ? req.body.xdr : null;

    try {
      if (func && auth && auth.every((entry) => typeof entry === "string")) {
        const confirmed = await stellar.submitRelayerFuncAuth(func, auth as string[]);
        if (!confirmed) {
          res.status(502).json({
            success: false,
            error: "Relayer submission failed",
            errorCode: "ONCHAIN_FAILED",
          });
          return;
        }
        res.json({ success: true, hash: confirmed.hash, status: "SUCCESS" });
        return;
      }
      if (xdr) {
        const confirmed = await stellar.submitRelayerXdr(xdr);
        if (!confirmed) {
          res.status(502).json({
            success: false,
            error: "Relayer XDR submission failed",
            errorCode: "ONCHAIN_FAILED",
          });
          return;
        }
        res.json({ success: true, hash: confirmed.hash, status: "SUCCESS" });
        return;
      }
      res.status(400).json({
        success: false,
        error: "Expected { func, auth } or { xdr }",
        errorCode: "INVALID_PARAMS",
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: (err as Error).message,
        errorCode: "ONCHAIN_FAILED",
      });
    }
  });

  return router;
}
