// src/printing/core/labelRenderer.ts
// Genera il documento etichetta a partire dai dati del prodotto e lo disegna su
// un canvas. Il layout è calcolato in millimetri e si adatta automaticamente al
// formato scelto, dando la massima evidenza al nome del prodotto.

// qrcode e jsbarcode (~150 kB in due) servono solo al disegno di QR/codice a
// barre sull'etichetta: vengono caricati on demand la prima volta che si
// rasterizza davvero un'etichetta, così non appesantiscono il resto.
import type { LabelPayload } from '@/lib/api';
import { mmToDots, type LabelDocument, type LabelElement, type ResolvedLabelFormat } from './types';

const loadQrCode = () => import('qrcode').then((m) => m.default);
const loadJsBarcode = () => import('jsbarcode').then((m) => m.default);

/** Corpo (mm) del testo informativo dell'etichetta: FISSO, non dipende dal
 * numero di righe, così le diciture non diventano mai più sottili quando i
 * campi compilati aumentano. */
const INFO_FONT_MM = 2.6;
/** Rapporto tra corpo del font e altezza di una riga (font = lineH * ratio). */
const INFO_LINE_RATIO = 0.66;
/** Stima della larghezza media di un carattere rispetto al corpo del font. */
const INFO_CHAR_RATIO = 0.55;
/** Massimo numero di righe su cui va a capo una singola dicitura informativa. */
const INFO_MAX_ROWS = 2;

/** Formatta una data ISO (YYYY-MM-DD) in formato italiano DD/MM/YYYY. */
export function formatDateIt(iso: string | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  if (y && m && d) return `${d}/${m}/${y}`;
  return iso;
}

/** Contenuto informativo del QR: identificativo del prodotto e lotto. */
function qrPayload(p: LabelPayload): string {
  const base = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const params = new URLSearchParams();
  params.set('prodotto', p.prodotto || '');
  params.set('lotto', p.lottoProdotto || '');
  return `${base}/?${params.toString()}`;
}

/**
 * Costruisce il documento etichetta con gli elementi posizionati.
 * Ordine visivo: nome prodotto (evidente) → righe informative → QR/barcode → ristorante.
 */
export function buildLabelDocument(payload: LabelPayload, format: ResolvedLabelFormat): LabelDocument {
  const { widthMm, heightMm, marginMm, fontScale } = format;
  const elements: LabelElement[] = [];

  const innerX = marginMm;
  const innerY = marginMm;
  const innerW = Math.max(widthMm - marginMm * 2, 8);
  const innerH = Math.max(heightMm - marginMm * 2, 6);

  // Riserve dal basso: nome ristorante e (opzionale) codice a barre.
  const brandH = format.showRestaurant ? Math.min(innerH * 0.14, 3.4) : 0;
  const barcodeH = format.showBarcode ? Math.min(innerH * 0.28, 7) : 0;

  const contentH = Math.max(innerH - brandH - barcodeH, 4);

  // Il nome del prodotto occupa la fascia superiore e resta l'elemento dominante.
  const nameH = Math.max(contentH * 0.3, 3.6);
  const infoH = Math.max(contentH - nameH, 2.5);

  const nameFont = Math.min(nameH * 0.62, 4.6) * fontScale;
  elements.push({
    type: 'text',
    text: payload.prodotto || '',
    x: innerX,
    y: innerY,
    w: innerW,
    h: nameH,
    fontMm: nameFont,
    bold: true,
    align: 'left',
    maxLines: 2,
    autoShrink: true,
  });

  // Area informativa: le righe occupano la sinistra se c'è il QR, altrimenti tutta la larghezza.
  const qrSize = format.showQr ? Math.min(infoH, innerW * 0.36) : 0;
  const gap = qrSize > 0 ? Math.max(innerW * 0.03, 1) : 0;
  const infoW = Math.max(innerW - qrSize - gap, 10);

  // Font informativo FISSO: NON dipende dal numero di righe (prima era
  // `infoH / righe`), così all'aumentare dei campi compilati le diciture non
  // diventano mai più sottili. L'altezza riga deriva dal corpo, non dallo spazio.
  const infoFont = Math.min(INFO_FONT_MM, 3.1) * fontScale;
  const lineH = infoFont / INFO_LINE_RATIO;

  // Dicitura della data di scadenza: NON è univoca. Il termine perentorio
  // ("da consumarsi entro", Reg. UE 1169/2011 art. 9(1)(f)) è obbligatorio per
  // i prodotti molto deperibili e prevale sulla sicurezza; il termine minimo di
  // conservazione ("da consumarsi preferibilmente entro", art. 9(1)(g)) riguarda
  // invece la qualità. Quando l'azienda non ha scelto, si usa la dicitura
  // neutra "Scadenza" per non attribuire un significato non voluto.
  const expiryPrefix =
    payload.dateType === 'use_by'
      ? 'Da consumarsi entro'
      : payload.dateType === 'best_before'
        ? 'Da consumarsi preferibilmente entro'
        : payload.dateType === 'internal'
          ? 'Termine interno'
          : 'Scadenza';

  // Voci informative in ordine di stampa, ciascuna con una priorità (0 = più
  // importante, scartata per ultima quando lo spazio non basta). La riga con la
  // data riportava erroneamente il nome del prodotto: qui il nome è già
  // l'elemento dominante in alto, quindi va indicata la PRODUZIONE.
  type InfoItem = { text: string; priority: number };
  const items: InfoItem[] = [{ text: `Produzione: ${formatDateIt(payload.dataProduzione)}`, priority: 3 }];
  if (payload.preparatoIl) items.push({ text: `Preparato: ${payload.preparatoIl}`, priority: 7 });
  items.push({ text: `${expiryPrefix}: ${formatDateIt(payload.dataScadenza)}`, priority: 0 });
  items.push({ text: `Lotto: ${payload.lottoProdotto || '—'}`, priority: 1 });
  if (payload.quantita) {
    const q = payload.unita ? `${payload.quantita} ${payload.unita}` : payload.quantita;
    items.push({ text: `Quantità: ${q}`, priority: 6 });
  }
  // Condizioni di conservazione (consigliate per tutelare la sicurezza e
  // l'indicazione corretta; non sempre obbligatorie per legge).
  if (payload.conservazione) items.push({ text: `Conservazione: ${payload.conservazione}`, priority: 4 });
  // Allergeni a presenza INTENZIONALE (Reg. UE 1169/2011 art. 9(1)(c), Allegato II).
  if (payload.allergeni?.length) items.push({ text: `Allergeni: ${payload.allergeni.join(', ')}`, priority: 2 });
  // Contaminazione crociata: concetto DISTINTO dagli allergeni intenzionali;
  // va dichiarato con la dicitura "può contenere".
  if (payload.contaminazioneCrociata?.length) {
    items.push({ text: `Può contenere: ${payload.contaminazioneCrociata.join(', ')}`, priority: 5 });
  }

  // Manda a capo (fino a INFO_MAX_ROWS) le diciture troppo lunghe per la
  // larghezza disponibile, mantenendo il font fisso. L'ultima riga assorbe
  // l'eventuale eccedenza così nessuna parola viene mai persa.
  const charW = Math.max(infoFont * INFO_CHAR_RATIO, 0.1);
  const charsPerRow = Math.max(1, Math.floor(infoW / charW));
  const wrapItem = (text: string): string[] => {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length === 0) return [''];
    const out: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= charsPerRow || current === '') current = candidate;
      else {
        out.push(current);
        current = word;
      }
    }
    out.push(current);
    if (out.length > INFO_MAX_ROWS) {
      const head = out.slice(0, INFO_MAX_ROWS - 1);
      head.push(out.slice(INFO_MAX_ROWS - 1).join(' '));
      return head;
    }
    return out;
  };
  const itemRows = items.map((it) => wrapItem(it.text));

  // Quante unità-riga entrano nell'area informativa a font fisso.
  const capacity = Math.max(1, Math.floor(infoH / lineH));

  // Selezione per priorità: includo le voci più importanti finché entrano nello
  // spazio. Se nemmeno la più importante entra, la stampo comunque (mai vuoto).
  const order = items.map((_, i) => i).sort((a, b) => items[a].priority - items[b].priority || a - b);
  const kept = new Set<number>();
  let used = 0;
  for (const idx of order) {
    if (used + itemRows[idx].length <= capacity || kept.size === 0) {
      kept.add(idx);
      used += itemRows[idx].length;
    }
  }

  // Emette le voci in ordine naturale, con le rispettive righe a font fisso.
  let rowIndex = 0;
  items.forEach((_, idx) => {
    if (!kept.has(idx)) return;
    itemRows[idx].forEach((text, k) => {
      elements.push({
        type: 'text',
        text,
        x: innerX,
        y: innerY + nameH + (rowIndex + k) * lineH,
        w: infoW,
        h: lineH,
        fontMm: infoFont,
        align: 'left',
        maxLines: 1,
        autoShrink: true,
      });
    });
    rowIndex += itemRows[idx].length;
  });

  if (qrSize > 0) {
    elements.push({
      type: 'qr',
      data: qrPayload(payload),
      x: innerX + innerW - qrSize,
      y: innerY + nameH + (infoH - qrSize) / 2,
      size: qrSize,
    });
  }

  if (barcodeH > 0) {
    elements.push({
      type: 'barcode',
      data: payload.lottoProdotto || '-',
      format: format.barcodeFormat,
      x: innerX,
      y: innerY + contentH,
      w: innerW,
      h: barcodeH - 0.6,
    });
  }

  if (brandH > 0) {
    elements.push({
      type: 'text',
      text: payload.ristorante || '',
      x: innerX,
      y: innerY + innerH - brandH,
      w: innerW,
      h: brandH,
      fontMm: Math.min(brandH * 0.72, 2.6) * fontScale,
      bold: true,
      align: 'center',
      maxLines: 1,
      autoShrink: true,
    });
  }

  return { format, elements };
}

/** Spezza il testo in righe che rientrano in `maxWidthPx` (massimo `maxLines`). */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidthPx: number, maxLines: number): string[] {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const out: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidthPx || current === '') {
      current = candidate;
    } else {
      out.push(current);
      current = word;
      if (out.length === maxLines) break;
    }
  }
  if (out.length < maxLines) out.push(current);
  return out.slice(0, maxLines);
}

/**
 * Disegna il documento su un canvas con la stessa risoluzione della stampante
 * (1 pixel canvas = 1 dot), per evitare riscalature in fase di rasterizzazione.
 */
export async function renderDocumentToCanvas(doc: LabelDocument): Promise<HTMLCanvasElement> {
  const { format } = doc;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(Math.round(mmToDots(format.widthMm, format.dpi)), 8);
  canvas.height = Math.max(Math.round(mmToDots(format.heightMm, format.dpi)), 8);

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas non disponibile');
  const pxPerMm = format.dpi / 25.4;

  // Sfondo bianco, testo nero: nessun antialiasing di riempimento.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  // Librerie di codifica caricate solo se il documento contiene QR/codice a barre.
  let qrLib: Awaited<ReturnType<typeof loadQrCode>> | null = null;
  let barcodeLib: Awaited<ReturnType<typeof loadJsBarcode>> | null = null;

  for (const el of doc.elements) {
    if (el.type === 'rect') {
      const x = el.x * pxPerMm;
      const y = el.y * pxPerMm;
      const w = el.w * pxPerMm;
      const h = el.h * pxPerMm;
      ctx.lineWidth = Math.max(el.widthMm * pxPerMm, 1);
      if (el.stroke) ctx.strokeRect(x, y, w, h);
      else ctx.fillRect(x, y, w, h);
      continue;
    }
    if (el.type === 'line') {
      ctx.lineWidth = Math.max(el.widthMm * pxPerMm, 1);
      ctx.beginPath();
      ctx.moveTo(el.x1 * pxPerMm, el.y1 * pxPerMm);
      ctx.lineTo(el.x2 * pxPerMm, el.y2 * pxPerMm);
      ctx.stroke();
      continue;
    }
    if (el.type === 'qr') {
      const sizePx = Math.max(Math.round(el.size * pxPerMm), 16);
      qrLib ??= await loadQrCode();
      // Canvas temporaneo: il QR va disegnato nitido e poi ridimensionato.
      const tmp = document.createElement('canvas');
      await qrLib.toCanvas(tmp, el.data, { margin: 0, width: sizePx, errorCorrectionLevel: 'M' });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmp, Math.round(el.x * pxPerMm), Math.round(el.y * pxPerMm), sizePx, sizePx);
      continue;
    }
    if (el.type === 'barcode') {
      const wPx = Math.max(Math.round(el.w * pxPerMm), 32);
      const hPx = Math.max(Math.round(el.h * pxPerMm), 12);
      barcodeLib ??= await loadJsBarcode();
      const tmp = document.createElement('canvas');
      try {
        barcodeLib(tmp, el.data || '-', {
          format: el.format,
          width: 2,
          height: Math.max(hPx - 14, 10),
          displayValue: false,
          margin: 0,
          background: '#ffffff',
          lineColor: '#000000',
        });
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, Math.round(el.x * pxPerMm), Math.round(el.y * pxPerMm), wPx, hPx);
      } catch {
        // Lotto non valido per il formato scelto: si omette il codice a barre.
      }
      continue;
    }

    // Testo: adatta il font al riquadro, riducendo la dimensione se necessario.
    const boxW = el.w * pxPerMm;
    const boxH = el.h * pxPerMm;
    let fontPx = el.fontMm * pxPerMm;
    const weight = el.bold ? '700' : '400';
    let lines: string[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      ctx.font = `${weight} ${fontPx}px Inter, system-ui, sans-serif`;
      lines = wrapText(ctx, el.text, boxW, el.maxLines ?? 1);
      const need = lines.length * fontPx * 1.15;
      // Riga troncata (testo su una riga più largo del riquadro): va ridotta
      // finché non rientra, altrimenti andrebbero perse delle parole.
      const truncated = (el.maxLines ?? 1) === 1 && lines.length === 1 && lines[0] !== el.text;
      if ((!truncated && need <= boxH) || !el.autoShrink) break;
      fontPx *= 0.86;
    }
    ctx.font = `${weight} ${fontPx}px Inter, system-ui, sans-serif`;
    const lineHeight = fontPx * 1.15;
    lines.forEach((line, i) => {
      const textW = ctx.measureText(line).width;
      let x = el.x * pxPerMm;
      if (el.align === 'center') x += (boxW - textW) / 2;
      else if (el.align === 'right') x += boxW - textW;
      ctx.fillText(line, Math.round(x), Math.round(el.y * pxPerMm + i * lineHeight));
    });
  }

  return canvas;
}

/** Genera un'anteprima PNG (data URL) dell'etichetta. */
export async function renderLabelPreview(payload: LabelPayload, format: ResolvedLabelFormat): Promise<string> {
  const canvas = await renderDocumentToCanvas(buildLabelDocument(payload, format));
  return canvas.toDataURL('image/png');
}
