export const SUPPORT_WHATSAPP_NUMBER = '628888568389';
export const SUPPORT_WHATSAPP_DISPLAY = '0888-8568-389';

export function buildWhatsAppUrl(message: string): string {
  const encoded = encodeURIComponent(message);
  return `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}?text=${encoded}`;
}

export function buildPlanOrderWhatsAppUrl(params: {
  planName: string;
  billingCycle: 'monthly' | 'annual';
  priceLabel: string;
  referenceId?: string;
  note?: string;
}): string {
  const cycleText = params.billingCycle === 'annual' ? 'Tahunan (Hemat 20%)' : 'Bulanan';
  const lines = [
    'Halo Admin Naysoft Studio,',
    `Saya ingin berlangganan *Paket ${params.planName}* (${cycleText} — ${params.priceLabel}).`,
  ];
  if (params.referenceId) {
    lines.push(`Kode referensi: ${params.referenceId}`);
  }
  if (params.note && params.note.trim()) {
    lines.push(`Catatan: ${params.note.trim()}`);
  }
  lines.push('Mohon info cara pembayaran dan aktivasinya. Terima kasih.');
  return buildWhatsAppUrl(lines.join('\n'));
}
