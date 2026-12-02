/**
 * The installed app's icon is the agent's picture. The browser draws the sizes
 * phones ask for, and Faro serves them; a phone picks the new icon up the next
 * time it checks the app (on Android, within a day or so).
 */

const SIZES: Array<[string, number]> = [
  ['icon-180.png', 180],
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['icon-maskable-512.png', 512],
];

async function draw(bitmap: ImageBitmap, size: number): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas');
  context.fillStyle = '#0b0f1a';
  context.fillRect(0, 0, size, size);
  // The picture fills the square: phones cut their own shape (circle, squircle) out of it.
  const side = Math.min(bitmap.width, bitmap.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/png');
}

export async function publishAppIcon(avatar: string): Promise<void> {
  const blob = await fetch(avatar, { credentials: 'same-origin' }).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.blob();
  });
  const bitmap = await createImageBitmap(blob);
  const icons: Record<string, string> = {};
  try {
    for (const [name, size] of SIZES) icons[name] = await draw(bitmap, size);
  } finally {
    bitmap.close();
  }
  const response = await fetch('/faro/api/app-icon', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ icons, source: avatar }),
  });
  if (!response.ok) throw new Error(String(response.status));
}
