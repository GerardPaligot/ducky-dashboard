export type OrcaPlaces = { folder: string; paths: string[] };
export const places: Record<"linux" | "darwin", OrcaPlaces>;
export const screenReader: string;
