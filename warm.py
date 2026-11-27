# warm.py — Pre-demo cache warmer running real NSE analyses for TCS, INFY, and RELIANCE.
"""Pre-demo cache warming script for NOKE Markets.

Runs real `/api/analyze` requests against a running NOKE Markets instance for
`TCS`, `INFY`, and `RELIANCE` in parallel so the 10-minute per-symbol cache is
populated before a live demo. Uses only the Python standard library.

Usage:
    python warm.py
    python warm.py --base-url https://noke-markets-xxxxx-el.a.run.app
    python warm.py --verify-cache
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

DEFAULT_SYMBOLS: tuple[str, ...] = ("TCS", "INFY", "RELIANCE")
DEFAULT_BASE_URL: str = os.getenv("NOKE_BASE_URL", "http://127.0.0.1:8080")


@dataclass(frozen=True)
class WarmResult:
    """Measured outcome of warming a single NSE symbol."""

    symbol: str
    status_code: int
    latency_seconds: float
    cache_header: str
    ok: bool
    verdict: str
    search_available: bool
    error: str | None = None


def fetch_symbol_analysis(base_url: str, symbol: str, timeout: float = 90.0) -> WarmResult:
    """Execute one real HTTP `GET /api/analyze?symbol=...` request and measure latency."""
    endpoint = f"{base_url.rstrip('/')}/api/analyze?{urllib.parse.urlencode({'symbol': symbol})}"
    req = urllib.request.Request(endpoint, headers={"Accept": "application/json"})
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.getcode()
            cache_hdr = resp.headers.get("X-Cache", "UNKNOWN")
            payload = json.loads(resp.read().decode("utf-8"))
        dt = time.perf_counter() - t0
        reliability = payload.get("reliability") or {}
        return WarmResult(
            symbol=symbol,
            status_code=status,
            latency_seconds=dt,
            cache_header=cache_hdr,
            ok=bool(payload.get("ok")),
            verdict=str(reliability.get("verdict") or "Unknown"),
            search_available=bool(payload.get("search_available")),
            error=payload.get("error"),
        )
    except urllib.error.HTTPError as exc:
        dt = time.perf_counter() - t0
        detail = exc.read().decode("utf-8", errors="ignore")
        return WarmResult(
            symbol=symbol,
            status_code=exc.code,
            latency_seconds=dt,
            cache_header="ERROR",
            ok=False,
            verdict="Error",
            search_available=False,
            error=detail[:200],
        )
    except Exception as exc:
        dt = time.perf_counter() - t0
        return WarmResult(
            symbol=symbol,
            status_code=0,
            latency_seconds=dt,
            cache_header="ERROR",
            ok=False,
            verdict="Error",
            search_available=False,
            error=str(exc),
        )


async def warm_symbols(
    base_url: str,
    symbols: tuple[str, ...] = DEFAULT_SYMBOLS,
    sequential: bool = False,
) -> list[WarmResult]:
    """Run real analyses for `symbols` concurrently (or sequentially) to populate the cache."""
    if sequential:
        results: list[WarmResult] = []
        for sym in symbols:
            results.append(await asyncio.to_thread(fetch_symbol_analysis, base_url, sym))
        return results

    tasks = [asyncio.to_thread(fetch_symbol_analysis, base_url, sym) for sym in symbols]
    return list(await asyncio.gather(*tasks))


def print_summary(title: str, results: list[WarmResult], wall_seconds: float) -> None:
    """Print a compact summary table of latency, cache state, and verdict per symbol."""
    print(f"\n{title} (wall time: {wall_seconds:.2f}s)")
    print("-" * 82)
    print(f"{'Symbol':<12} {'HTTP':<6} {'Latency':<10} {'Cache':<8} {'Search':<8} {'Verdict'}")
    print("-" * 82)
    for r in results:
        search_txt = "yes" if r.search_available else "no"
        print(
            f"{r.symbol:<12} {r.status_code:<6} {r.latency_seconds:>6.2f}s   "
            f"{r.cache_header:<8} {search_txt:<8} {r.verdict}"
        )
        if r.error:
            print(f"  -> error: {r.error}")
    print("-" * 82)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for the cache warmer."""
    parser = argparse.ArgumentParser(
        description="Warm the NOKE Markets 10-minute cache with real analyses for TCS, INFY, and RELIANCE."
    )
    parser.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"Base URL of the running NOKE Markets server (default: {DEFAULT_BASE_URL}).",
    )
    parser.add_argument(
        "--symbols",
        nargs="+",
        default=list(DEFAULT_SYMBOLS),
        help="NSE symbols to warm (default: TCS INFY RELIANCE).",
    )
    parser.add_argument(
        "--sequential",
        action="store_true",
        help="Run symbols one by one instead of concurrently.",
    )
    parser.add_argument(
        "--verify-cache",
        action="store_true",
        help="Run a second pass immediately afterward to verify 10-minute cache hits.",
    )
    return parser.parse_args(argv)


async def async_main(argv: list[str] | None = None) -> int:
    """Run the warm-up pass (and optional cache-hit verification pass) and return exit code."""
    args = parse_args(argv)
    symbols = tuple(s.strip().upper() for s in args.symbols if s.strip())

    t0 = time.perf_counter()
    results = await warm_symbols(args.base_url, symbols=symbols, sequential=args.sequential)
    print_summary(f"NOKE Markets Cache Warm-up ({args.base_url})", results, time.perf_counter() - t0)

    if args.verify_cache:
        t1 = time.perf_counter()
        cached_results = await warm_symbols(args.base_url, symbols=symbols, sequential=False)
        print_summary("Cache-Hit Verification Pass", cached_results, time.perf_counter() - t1)

    return 0 if all(r.ok for r in results) else 1


def main() -> None:
    """CLI entrypoint for `python warm.py`."""
    sys.exit(asyncio.run(async_main()))


if __name__ == "__main__":
    main()
