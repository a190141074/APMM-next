import { appService as api } from "./app";
import { IPC } from "../ipc/commands";
import type { PublicationImage } from "../ipc/generated/PublicationImage";

export const publicationService = {
  image: (sha256: string) => api.command<string>(IPC.publication_image, { sha256 }),
  addImage: (path: string) => api.command<PublicationImage>(IPC.publication_add_image, { path }),
};
