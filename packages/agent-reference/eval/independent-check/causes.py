# AUTHORED-BY Claude Opus 5.6
"""Why the two programs differ, in the four classes used by the review of 24 December 2026.

Each entry was assigned by reading the recorded run and the specification after the comparison. It is
a judgement of the author of this program, not a measurement. A difference that no entry describes is
reported as `unexplained`, so a new one cannot pass unnoticed.
"""

SPECIFICATION = "specification gap"
TRACE = "missing from the trace"
CHECKER = "checker error or gap"
REFERENCE = "reference error"
CLASSES = (SPECIFICATION, TRACE, CHECKER, REFERENCE)

SETTLEMENT = ("settlement-ap2", "settlement-acp", "settlement-mpp", "settlement-x402")
LOCAL = "the header names a configuration that no scenario, profile or vocabulary file names"
PROCESSOR = "`processor-agent` and its key are added while the run executes; the scenario file does not describe it"
RULE = "the source or fitness rule for this settlement object is added while the run executes; no input file holds it"
STATUS = "this program does not check approval levels or the status of a mandate"

# (check, mine, theirs, a condition on the row or None, class, cause)
KNOWN = [
    ("integrity", "unsigned-public-request", "intact", None, SPECIFICATION,
     "`public-read/0.1` pins a registry without this code, and CORE section 9 lets the nearest one be recorded"),
    ("integrity", "intact", "lifetime-too-long", None, SPECIFICATION, "a longest lifetime is required and no number is given"),
    ("integrity", "intact", "bounds-exceeded", None, SPECIFICATION, "limits on size are required and no number is given (MW-13, CORE-E-12)"),
    ("integrity", "sender-key-mismatch", "unsupported-configuration", None, SPECIFICATION,
     "both refuse a sender whose form of name is not accepted; the text does not say which code"),
    ("integrity", "unsupported-configuration", "configuration-mismatch", None, SPECIFICATION,
     "both refuse a step down to a weaker configuration; BL-9 gives no code"),
    ("integrity", "unsupported-configuration", "intact", lambda r: r["configuration"].endswith("-local"), TRACE, LOCAL),
    ("integrity", "receiver-not-described", "intact", lambda r: r["agent"] == "processor-agent", TRACE, PROCESSOR),
    ("integrity", "unknown-key", "intact", lambda r: r["configuration"] == "settlement-ap2", TRACE, PROCESSOR),
    ("integrity", "intact", "human-parity-mismatch", None, TRACE, "the readable copy of the email is not recorded"),
    ("integrity", "intact", "sender-key-mismatch", lambda r: r["configuration"] == "identity-webid", TRACE,
     "the fetched profile that lists the other key is not recorded"),
    ("integrity", "intact", "bad-signature", lambda r: r["configuration"] == "authenticity-selective-disclosure", CHECKER,
     "this program does not check selective disclosure"),
    ("integrity", "retry", "intact", None, CHECKER, "a message held for approval is judged again; this program sees a retry"),
    ("source", "source-not-authoritative", "source-accepted", lambda r: r["configuration"] in SETTLEMENT, TRACE, RULE),
    ("source", "source-unknown", "source-accepted", lambda r: r["configuration"] in SETTLEMENT, TRACE, RULE),
    ("source", "unknown-key", "source-accepted", lambda r: r["configuration"] == "settlement-ap2", TRACE, PROCESSOR),
    ("source", "source-accepted", "source-accepted source-unknown", lambda r: r["scenario"].startswith("emergency-access"),
     CHECKER, "this program does not check the role that the register gives the requester"),
    ("representation", "authority-valid", "assurance-insufficient", None, CHECKER, STATUS),
    ("representation", "authority-valid", "mandate-withdrawn", None, CHECKER, STATUS),
    ("representation", "authority-valid", "representation-expired", None, TRACE,
     "the statement ended while the message was in transit, and the time of receipt is not recorded"),
    ("representation", "authority-valid", "no-action", None, CHECKER,
     "this program checks a representation also where the message asks for nothing"),
    ("representation", "authority-valid", "authority-valid no-action", None, CHECKER,
     "this program does not give `no-action` for the other statement in the message"),
    ("representation", "authority-valid", "authority-valid no-agreement", None, CHECKER,
     "this program does not check commitments"),
    ("fitness", "no-rule", "fit-for-use", lambda r: r["configuration"] in SETTLEMENT, TRACE, RULE),
    ("fitness", "fit-for-use", "fit-for-use no-claims", None, CHECKER,
     "this program does not say that a statement delivered by reference is judged after it is read"),
    ("fitness", "fit-for-use", "evidence-missing fit-for-use", None, CHECKER,
     "this program does not check that every claim the task needs is present"),
    ("fitness", "fit-for-use", "fit-for-use unsupported-term", None, CHECKER, "this program does not check mappings of terms"),
]


def cause(check, mine, theirs, row):
    for *what, condition, group, why in KNOWN:
        if what == [check, mine, theirs] and (condition is None or condition(row)):
            return group, why
    return "unexplained", f"{row['trace']} seq {row['seq']}"
