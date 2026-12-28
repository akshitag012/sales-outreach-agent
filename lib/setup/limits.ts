/** Limits of the quick setup's files, shared by the browser and the server. */
export const MAX_DOCUMENTS = 10;
export const MAX_FILE_BYTES = 20_000_000;
/** Text kept from one document. */
export const MAX_TEXT_CHARS = 150_000;
/** A PDF is sent in parts of this size: Vercel refuses a request over 4.5 MB. */
export const PART_BYTES = 3_000_000;

const MB = (bytes: number) => `${(bytes / 1_000_000).toFixed(bytes < 100_000_000 ? 1 : 0).replace(/\.0$/, "")} MB`;
export const tooBig = (name: string, bytes: number) => `${name} is ${MB(bytes)}. The limit is ${MB(MAX_FILE_BYTES)}. Save a smaller copy, or only the pages that matter, and add that.`;
export const notPdf = (name: string) => `${name} is not a PDF the app can open. Open it on your computer, save it as a PDF again and add that one.`;
