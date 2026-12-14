/**
 * Copies text so that pasting it elsewhere works: in Faro Phone through the phone's own
 * clipboard (the WebView's clipboard API often fails silently), in a browser through the
 * clipboard API, and failing that through a hidden text field. Resolves true when copied.
 */
export async function copyText(text: string): Promise<boolean> {
  const phone = (window as unknown as { FaroPhone?: { copyText?(text: string): boolean } }).FaroPhone;
  try {
    if (phone?.copyText?.(text)) return true;
  } catch {
    // An older Faro Phone without copyText: try the browser's ways.
  }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Not allowed here (no focus, no permission): fall back below.
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  field.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  field.remove();
  return ok;
}
