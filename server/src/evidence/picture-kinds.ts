/** The pictures whose text is read, whose page is shown and which are compared with the moments of a video. */
export const PICTURES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/tiff', 'image/gif', 'image/bmp'];

/** A scanner puts many pages into one such file. Every other picture is one page. */
export const holdsPages = (mimeType: string | null | undefined): boolean => mimeType === 'image/tiff';
