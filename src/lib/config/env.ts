// Environment configuration
// For iframe embed URLs - protocol-relative URL for better embedding across http/https contexts
export const PAGES_URL = import.meta.env.VITE_PAGES_URL || '//localhost:3000/pages';

// For direct links to hyphy-eye - protocol-relative URL for better embedding across http/https contexts
export const HYPHY_EYE_URL = import.meta.env.VITE_HYPHY_EYE_URL || '//vision.hyphy.org';

// For local development override - use proxy path to enable localStorage sharing
export const DEV_HYPHY_EYE_URL = import.meta.env.DEV ? '/hyphy-eye' : null;

// Final URL to use - prefers the env var, falls back to dev proxy URL in development, or production URL
export const FINAL_HYPHY_EYE_URL =
	import.meta.env.VITE_HYPHY_EYE_URL || DEV_HYPHY_EYE_URL || HYPHY_EYE_URL;

// When in production (or cloudflare), PAGES_URL will be '//responsive-iframe.hyphy-eye.pages.dev/pages'
// In development, it will be '//localhost:3000/pages'

// Datamonkey backend server configuration
export const DATAMONKEY_SERVER_URL =
	import.meta.env.VITE_DATAMONKEY_SERVER_URL || 'http://localhost:7015';

// How long a finished backend result stays available through its share link, in days. This is
// the figure the UI states to users; it must match the server's result_retention_days
// (DM_RESULT_RETENTION_DAYS) and whatever pruning of the backend's output directories ops runs.
export const RESULT_RETENTION_DAYS = Number(import.meta.env.VITE_RESULT_RETENTION_DAYS) || 365;

// Publishing a locally produced result to the server (opt-in). Off unless the deployment sets
// VITE_PUBLISH_ENABLED=true, which should match the backend's publish_enabled. The backend
// is the authority on all three limits; these are the figures the UI checks and states.
export const PUBLISH_ENABLED = import.meta.env.VITE_PUBLISH_ENABLED === 'true';
export const PUBLISH_MAX_BYTES = Number(import.meta.env.VITE_PUBLISH_MAX_BYTES) || 16 * 1024 * 1024;
// Display only: how long the server keeps a published result (published_retention_days).
export const PUBLISHED_RETENTION_DAYS =
	Number(import.meta.env.VITE_PUBLISHED_RETENTION_DAYS) || 365;
