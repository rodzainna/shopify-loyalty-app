// A Function silently loses a metafield over 10,000 bytes, so the config is
// capped well below that and a save above the cap is refused.
export const MAX_ACTIVE_CAMPAIGNS = 10;
export const MAX_LEVELS = 5;
export const MAX_PRODUCTS_PER_REWARD = 20;
export const MAX_CONFIG_BYTES = 9_000;

export const MAX_NAME_LENGTH = 60;
// 100% in hundredths of a percent
export const MAX_PERCENT = 10_000;
// Anything bigger is a typo, and keeps sums safe as integers
export const MAX_AMOUNT_MINOR = 1_000_000_000;
export const MAX_THRESHOLD = 1_000_000_000_000;
