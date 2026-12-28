/** Browser side of adding a file in the quick setup. */
export const ACCEPT = ".pdf,.docx,.pptx,.xlsx,.csv,.txt,.md";
export type Uploaded = { error?: undefined; id: string } | { error: string };

/** Office and text files are opened in the browser and only their words are sent. A PDF is sent in parts. */
export async function uploadFile(_file: File, _onProgress?: (share: number) => void): Promise<Uploaded> {
  return { error: "Not built yet" };
}
