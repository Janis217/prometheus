package ch.zhaw.prometheus.spi;

public enum InferencePurpose {
    BEHAVIOUR, NONVERBAL, DECISION, EXTRACTION, SUMMARY,
    /** Navigation choices of the AI pilot. Uses the extraction route until it has its own. */
    SIMULATION
}
