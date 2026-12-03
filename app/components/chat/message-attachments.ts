import type { AnyPart } from '~/lib/persistence/messageMigration';

export const createMessageParts = (text: string, images: string[] = []): AnyPart[] => {
  const parts: AnyPart[] = [
    {
      type: 'text',
      text,
    },
  ];

  // Add image parts if any
  images.forEach((imageData) => {
    // Extract correct MIME type from the data URL
    const mediaType = imageData.split(';')[0].split(':')[1] || 'image/jpeg';

    /*
     * v5 shape: mediaType plus a complete data URL. v4 stored bare base64
     * in `data`, which v5 cannot parse because it calls new URL(part.url).
     */
    parts.push({
      type: 'file',
      mediaType,
      url: imageData,
    });
  });

  return parts;
};

/*
 * v5 removed the Attachment type and the experimental_attachments option.
 * Uploaded files now travel as `file` parts on the message itself, with a
 * complete data URL in `url` because the server calls new URL() on it.
 */
export const filesToFileParts = async (files: File[]): Promise<AnyPart[]> => {
  if (files.length === 0) {
    return [];
  }

  return Promise.all(
    files.map(
      (file) =>
        new Promise<AnyPart>((resolve) => {
          const reader = new FileReader();

          reader.onloadend = () => {
            resolve({
              type: 'file',
              mediaType: file.type,
              filename: file.name,
              url: reader.result as string,
            });
          };
          reader.readAsDataURL(file);
        }),
    ),
  );
};
