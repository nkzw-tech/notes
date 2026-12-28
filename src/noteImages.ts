import { useLayoutEffect, useRef, useState } from 'react';
import type { ImageOptions } from '../editor/MarkdownImages.tsx';

export function useNoteImages(path: string): ImageOptions {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [images] = useState<ImageOptions>(() => {
    const image = window.meetings?.image;
    if (!image) {
      return {};
    }
    return {
      async onUploadAsset(file) {
        if (file.size > 16 * 1024 * 1024) {
          throw Error('Choose an image up to 16 MB.');
        }
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(Error('Could not read the image.'));
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.readAsDataURL(file);
        });
        if (!mounted.current || image !== window.meetings?.image) {
          throw Error('Open the original note to add this image.');
        }
        return image({ data, name: file.name, path });
      },
      resolveImage: (href) => image({ href, path }),
    };
  });
  return images;
}
