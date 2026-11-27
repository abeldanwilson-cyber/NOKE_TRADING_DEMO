# app/reliability.py — Evidence-consistency gate checks and reliability verdict computation.
"""Reliability verdict logic for NOKE Markets.

Implements a strict evidence-consistency check (never a price prediction).
Returns `'No reliable signal'` whenever ANY of the five required gates fail:
1. Price data fetch fails (`price_data_ok` is False)
2. Fewer than `min_trading_days` (200) of NSE trading history
3. Technical signal agreement is below `signal_agreement_threshold` (or tied)
4. Gemini research/synthesis call fails (`gemini_ok` is False)
5. Gemini `evidence_confidence` is below `min_evidence_confidence` (0.6)

Only when all five gates pass does it return `'Bullish'`, `'Bearish'`, or `'Neutral'`
along with a combined confidence score and supporting evidence items.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.config import DISCLAIMER_TEXT, HONESTY_NOTE, Settings, get_settings
from app.signals import SignalReport


@dataclass(frozen=True)
class ReliabilityVerdict:
    """Structured output of the reliability and evidence-consistency engine."""

    verdict: str
    is_reliable: bool
    badge_color: str
    confidence: float | None
    signal_agreement: float | None
    evidence_confidence: float | None
    gates: dict[str, bool]
    supporting_evidence: list[str]
    blocking_reasons: list[str]
    honesty_note: str = HONESTY_NOTE
    disclaimer: str = DISCLAIMER_TEXT

    def to_dict(self) -> dict[str, object]:
        """Serialize the reliability verdict into a JSON-compatible dictionary."""
        return {
            "verdict": self.verdict,
            "is_reliable": self.is_reliable,
            "badge_color": self.badge_color,
            "confidence": self.confidence,
            "signal_agreement": (
                round(self.signal_agreement, 4) if self.signal_agreement is not None else None
            ),
            "evidence_confidence": (
                round(self.evidence_confidence, 4) if self.evidence_confidence is not None else None
            ),
            "gates": self.gates,
            "supporting_evidence": self.supporting_evidence,
            "blocking_reasons": self.blocking_reasons,
            "honesty_note": self.honesty_note,
            "disclaimer": self.disclaimer,
        }


def _clamp_unit_interval(value: float) -> float:
    """Clamp a floating-point score to the closed interval [0.0, 1.0]."""
    return max(0.0, min(1.0, float(value)))


def evaluate_reliability(
    *,
    price_data_ok: bool,
    trading_days: int = 0,
    signal_report: SignalReport | None = None,
    gemini_ok: bool = False,
    evidence_confidence: float | None = None,
    gemini_reasons: list[str] | None = None,
    price_error: str | None = None,
    gemini_error: str | None = None,
    settings: Settings | None = None,
) -> ReliabilityVerdict:
    """Evaluate all five reliability gates and compute the honest verdict."""
    cfg = settings or get_settings()
    reasons_from_gemini = [r.strip() for r in (gemini_reasons or []) if r and r.strip()]

    norm_evidence_conf = (
        _clamp_unit_interval(evidence_confidence) if evidence_confidence is not None else None
    )
    sig_agreement = signal_report.agreement_score if signal_report is not None else None

    gates: dict[str, bool] = {
        "price_data_ok": bool(price_data_ok),
        "min_trading_days_ok": bool(price_data_ok and trading_days >= cfg.min_trading_days),
        "signal_agreement_ok": bool(
            price_data_ok
            and signal_report is not None
            and not signal_report.has_tie
            and signal_report.agreement_score >= cfg.signal_agreement_threshold
        ),
        "gemini_ok": bool(gemini_ok),
        "evidence_confidence_ok": bool(
            gemini_ok
            and norm_evidence_conf is not None
            and norm_evidence_conf >= cfg.min_evidence_confidence
        ),
    }

    blocking_reasons: list[str] = []
    if not gates["price_data_ok"]:
        blocking_reasons.append(
            price_error or "NSE historical price data could not be fetched."
        )
    else:
        if not gates["min_trading_days_ok"]:
            blocking_reasons.append(
                f"Insufficient trading history: {trading_days} trading days available "
                f"(at least {cfg.min_trading_days} required for reliable 200-DMA context)."
            )
        if not gates["signal_agreement_ok"]:
            if signal_report is None:
                blocking_reasons.append("Technical indicators could not be computed.")
            elif signal_report.has_tie:
                blocking_reasons.append(
                    f"Technical indicators are tied ({signal_report.vote_counts}) with no clear majority."
                )
            else:
                blocking_reasons.append(
                    f"Technical signal agreement is {signal_report.agreement_score * 100.0:.0f}% "
                    f"(below the {cfg.signal_agreement_threshold * 100.0:.0f}% consistency threshold)."
                )

    if not gates["gemini_ok"]:
        blocking_reasons.append(
            gemini_error or "Grounded AI fundamental and news synthesis failed."
        )
    elif not gates["evidence_confidence_ok"]:
        conf_str = f"{norm_evidence_conf:.2f}" if norm_evidence_conf is not None else "N/A"
        blocking_reasons.append(
            f"Grounded fundamental/news evidence confidence is {conf_str} "
            f"(below the {cfg.min_evidence_confidence:.2f} reliability minimum)."
        )

    if not all(gates.values()):
        return ReliabilityVerdict(
            verdict="No reliable signal",
            is_reliable=False,
            badge_color="amber",
            confidence=None,
            signal_agreement=sig_agreement,
            evidence_confidence=norm_evidence_conf,
            gates=gates,
            supporting_evidence=reasons_from_gemini,
            blocking_reasons=blocking_reasons,
        )

    # All five gates passed; signal_report and norm_evidence_conf are guaranteed non-None.
    assert signal_report is not None
    assert norm_evidence_conf is not None

    dominant = signal_report.dominant_vote
    verdict_map = {
        "bullish": ("Bullish", "green"),
        "bearish": ("Bearish", "red"),
        "neutral": ("Neutral", "green"),
    }
    verdict_label, badge_color = verdict_map.get(dominant, ("No reliable signal", "amber"))
    if verdict_label == "No reliable signal":
        return ReliabilityVerdict(
            verdict="No reliable signal",
            is_reliable=False,
            badge_color="amber",
            confidence=None,
            signal_agreement=sig_agreement,
            evidence_confidence=norm_evidence_conf,
            gates=gates,
            supporting_evidence=reasons_from_gemini,
            blocking_reasons=["Technical signals did not produce a valid directional consensus."],
        )

    blended_confidence = _clamp_unit_interval(
        (cfg.signal_weight_in_confidence * signal_report.agreement_score)
        + (cfg.evidence_weight_in_confidence * norm_evidence_conf)
    )

    matching_count = signal_report.vote_counts.get(dominant, 0)
    total_signals = len(signal_report.signals)
    supporting: list[str] = [
        f"{matching_count} of {total_signals} technical signals align {verdict_label} "
        f"({signal_report.agreement_score * 100.0:.0f}% agreement across {trading_days} trading days)."
    ]
    for item in signal_report.signals:
        if item.vote == dominant:
            supporting.append(f"{item.label}: {item.formatted_value} — {item.detail}")
    supporting.extend(reasons_from_gemini)

    return ReliabilityVerdict(
        verdict=verdict_label,
        is_reliable=True,
        badge_color=badge_color,
        confidence=round(blended_confidence, 2),
        signal_agreement=sig_agreement,
        evidence_confidence=norm_evidence_conf,
        gates=gates,
        supporting_evidence=supporting,
        blocking_reasons=[],
    )
