/** True when Gmail and Calendar are sample data (USE_FIXTURES=1), so the UI can say so. */
export const gmailSimulated = () => process.env.USE_FIXTURES === "1";
