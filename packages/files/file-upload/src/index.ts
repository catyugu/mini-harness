/** Opaque transfer proof, always paired with the authenticated client on the server. */
export interface UploadReceipt {
  readonly token: string;
  readonly client: string;
}
