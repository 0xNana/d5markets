import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  resolveDocsHref,
  resolveHostRoute,
  resolveSiteHref,
  resolveSiteUrl,
} from "./host-routing";

function route(host: string, pathname: string, search = "") {
  return resolveHostRoute({ host, pathname, search });
}

describe("host routing", () => {
  it("keeps localhost and Vercel preview hosts on single-host routing", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "d5markets.vercel.app", "d5markets-git-preview.vercel.app"]) {
      assert.deepEqual(route(host, "/"), { action: "next" });
      assert.deepEqual(route(host, "/trade"), { action: "next" });
      assert.deepEqual(route(host, "/docs/quickstart"), { action: "next" });
      assert.deepEqual(route(host, "/app"), { action: "next" });
    }
  });

  it("serves the landing page on d5markets.xyz and redirects app and docs paths", () => {
    assert.deepEqual(route("d5markets.xyz", "/"), { action: "next" });
    assert.deepEqual(route("d5markets.xyz", "/trade", "?mode=binary"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/trade?mode=binary",
      status: 308,
    });
    assert.deepEqual(route("d5markets.xyz", "/trade/btc-5m"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/trade/btc-5m",
      status: 308,
    });
    assert.deepEqual(route("d5markets.xyz", "/app"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/trade",
      status: 308,
    });
    assert.deepEqual(route("d5markets.xyz", "/portfolio"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/portfolio",
      status: 308,
    });
    assert.deepEqual(route("d5markets.xyz", "/login"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/login",
      status: 308,
    });
    assert.deepEqual(route("d5markets.xyz", "/wallet"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/wallet",
      status: 308,
    });
    assert.deepEqual(route("d5markets.xyz", "/docs"), {
      action: "redirect",
      location: "https://docs.d5markets.xyz/",
      status: 308,
    });
    assert.deepEqual(route("d5markets.xyz", "/docs/quickstart", "?ref=nav"), {
      action: "redirect",
      location: "https://docs.d5markets.xyz/quickstart?ref=nav",
      status: 308,
    });
  });

  it("canonicalizes www.d5markets.xyz onto the apex marketing host", () => {
    assert.deepEqual(route("www.d5markets.xyz", "/"), {
      action: "redirect",
      location: "https://d5markets.xyz/",
      status: 308,
    });
    assert.deepEqual(route("www.d5markets.xyz", "/trade", "?mode=curve"), {
      action: "redirect",
      location: "https://d5markets.xyz/trade?mode=curve",
      status: 308,
    });
  });

  it("lands app.d5markets.xyz in the trading app and sends docs off-host", () => {
    assert.deepEqual(route("app.d5markets.xyz", "/"), {
      action: "redirect",
      location: "/trade",
      status: 308,
    });
    assert.deepEqual(route("app.d5markets.xyz", "/trade"), { action: "next" });
    assert.deepEqual(route("app.d5markets.xyz", "/explore"), { action: "next" });
    assert.deepEqual(route("app.d5markets.xyz", "/feed"), { action: "next" });
    assert.deepEqual(route("app.d5markets.xyz", "/leaderboard"), { action: "next" });
    assert.deepEqual(route("app.d5markets.xyz", "/portfolio"), { action: "next" });
    assert.deepEqual(route("app.d5markets.xyz", "/docs"), {
      action: "redirect",
      location: "https://docs.d5markets.xyz/",
      status: 308,
    });
    assert.deepEqual(route("app.d5markets.xyz", "/docs/api-and-websocket"), {
      action: "redirect",
      location: "https://docs.d5markets.xyz/api-and-websocket",
      status: 308,
    });
  });

  it("rewrites docs.d5markets.xyz onto /docs and keeps public URLs clean", () => {
    assert.deepEqual(route("docs.d5markets.xyz", "/"), {
      action: "rewrite",
      pathname: "/docs",
    });
    assert.deepEqual(route("docs.d5markets.xyz", "/quickstart"), {
      action: "rewrite",
      pathname: "/docs/quickstart",
    });
    assert.deepEqual(route("docs.d5markets.xyz", "/docs"), {
      action: "redirect",
      location: "/",
      status: 308,
    });
    assert.deepEqual(route("docs.d5markets.xyz", "/docs/smart-contracts"), {
      action: "redirect",
      location: "/smart-contracts",
      status: 308,
    });
    assert.deepEqual(route("docs.d5markets.xyz", "/trade"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/trade",
      status: 308,
    });
    assert.deepEqual(route("docs.d5markets.xyz", "/trade/eth-5m", "?mode=binary"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/trade/eth-5m?mode=binary",
      status: 308,
    });
    assert.deepEqual(route("docs.d5markets.xyz", "/app"), {
      action: "redirect",
      location: "https://app.d5markets.xyz/trade",
      status: 308,
    });
    assert.deepEqual(route("docs.d5markets.xyz", "/favicon.ico"), { action: "next" });
    assert.deepEqual(route("docs.d5markets.xyz", "/icon.svg"), { action: "next" });
    assert.deepEqual(route("docs.d5markets.xyz", "/site.webmanifest"), { action: "next" });
    assert.deepEqual(route("docs.d5markets.xyz", "/robots.txt"), { action: "next" });
    assert.deepEqual(route("docs.d5markets.xyz", "/_next/static/chunk.js"), { action: "next" });
  });
});

describe("cross-subdomain links", () => {
  it("keeps localhost and preview links on the current host", () => {
    assert.equal(resolveSiteHref("/trade", "localhost:3000"), "/trade");
    assert.equal(resolveDocsHref("quickstart", "d5markets.vercel.app"), "/docs/quickstart");
    assert.equal(resolveSiteHref("/docs", "localhost"), "/docs");
  });

  it("sends marketing, app, and docs links to the matching production hosts", () => {
    assert.equal(resolveSiteHref("/trade", "d5markets.xyz"), "https://app.d5markets.xyz/trade");
    assert.equal(resolveSiteHref("/docs", "d5markets.xyz"), "https://docs.d5markets.xyz/");
    assert.equal(
      resolveSiteHref("/docs/quickstart", "app.d5markets.xyz"),
      "https://docs.d5markets.xyz/quickstart",
    );
    assert.equal(resolveSiteHref("/", "app.d5markets.xyz"), "https://d5markets.xyz");
    assert.equal(resolveSiteHref("/trade", "docs.d5markets.xyz"), "https://app.d5markets.xyz/trade");
    assert.equal(resolveDocsHref("quickstart", "docs.d5markets.xyz"), "/quickstart");
    assert.equal(resolveDocsHref(null, "docs.d5markets.xyz"), "/");
  });

  it("resolves canonical site URLs from the request host", () => {
    assert.equal(resolveSiteUrl("d5markets.xyz", ""), "https://d5markets.xyz");
    assert.equal(resolveSiteUrl("app.d5markets.xyz", ""), "https://app.d5markets.xyz");
    assert.equal(resolveSiteUrl("docs.d5markets.xyz", ""), "https://docs.d5markets.xyz");
    assert.equal(resolveSiteUrl("localhost:3000", ""), "https://d5markets.xyz");
    assert.equal(resolveSiteUrl("d5markets.xyz", "https://preview.example"), "https://preview.example");
  });
});
