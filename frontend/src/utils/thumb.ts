/** A small copy of an uploaded photo. Lists show pictures the size of a stamp,
 *  and the full photo is around twenty times the download. */
export function thumb(url: string, width: 200 | 400 | 800): string {
  return url.includes('/api/images?key=') && !url.includes('&w=') ? `${url}&w=${width}` : url;
}
