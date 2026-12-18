/**
 * Hands a file to the browser to save under `filename` (the usual "download" of something the page
 * fetched itself). The object URL lives for the click only.
 */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // after the click has been handled
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
