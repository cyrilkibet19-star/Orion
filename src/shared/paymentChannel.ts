// Payment channel rules shared by the server (validation) and the UI (instructions).
// Orion collects tuition through ONE configurable M-Pesa channel per venue (or an organisation default):
//   - till    : Lipa na M-Pesa "Buy Goods and Services" Till Number
//   - paybill : Lipa na M-Pesa "Paybill" Business Number + account number
// Pool/venue charges are never collected through these channels (they are paid at the venue).

export type ChannelType = 'till' | 'paybill';

export interface PaymentChannelInput {
  channelType?: unknown;
  shortcode?: unknown;
  displayName?: unknown;
  instructions?: unknown;
}

export interface PaymentChannelView {
  channelType: ChannelType;
  shortcode: string;
  displayName: string;
  instructions: string;
}

export interface PaymentInstructions {
  title: string;
  fields: Array<{ key: string; label: string; value: string; copy: boolean }>;
  steps: string[];
  requiresAccountReference: boolean;
  note: string;
}

const SHORTCODE_RE = /^\d{5,7}$/;

export function validatePaymentChannel(input: PaymentChannelInput): { errors: string[]; value?: PaymentChannelView } {
  const errors: string[] = [];
  const type = input.channelType;
  if (type !== 'till' && type !== 'paybill') errors.push('Channel type must be "till" or "paybill".');
  const shortcode = typeof input.shortcode === 'string' ? input.shortcode.trim() : String(input.shortcode ?? '').trim();
  if (!SHORTCODE_RE.test(shortcode)) errors.push('Till / Paybill number must be 5 to 7 digits.');
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (displayName.length > 80) errors.push('Business name must be 80 characters or fewer.');
  const instructions = typeof input.instructions === 'string' ? input.instructions.trim() : '';
  if (instructions.length > 500) errors.push('Extra instructions must be 500 characters or fewer.');
  if (errors.length > 0) return { errors };
  return {
    errors,
    value: { channelType: type as ChannelType, shortcode, displayName, instructions },
  };
}

export function channelLabel(type: ChannelType): string {
  return type === 'till' ? 'Buy Goods Till' : 'Paybill';
}

export function buildPaymentInstructions(channel: PaymentChannelView, accountCode: string): PaymentInstructions {
  const business = channel.displayName ? ` (shows as "${channel.displayName}")` : '';
  if (channel.channelType === 'till') {
    return {
      title: 'Pay with M-Pesa Buy Goods Till',
      fields: [{ key: 'till', label: 'Till Number', value: channel.shortcode, copy: true }],
      steps: [
        'Open M-Pesa and choose Lipa na M-Pesa.',
        'Choose Buy Goods and Services.',
        `Enter Till Number ${channel.shortcode}${business}.`,
        'Enter the amount shown on your invoice and your M-Pesa PIN.',
        `Then submit the M-Pesa confirmation code on this page so we can match the payment to account ${accountCode}.`,
      ],
      // A Till has no account-number field, so the family account code cannot be attached to the payment.
      requiresAccountReference: false,
      note: 'A Till does not take an account number. Always submit your M-Pesa confirmation code below so the payment is matched to your account.',
    };
  }
  return {
    title: 'Pay with M-Pesa Paybill',
    fields: [
      { key: 'paybill', label: 'Business Number', value: channel.shortcode, copy: true },
      { key: 'account', label: 'Account Number', value: accountCode, copy: true },
    ],
    steps: [
      'Open M-Pesa and choose Lipa na M-Pesa.',
      'Choose Paybill.',
      `Enter Business Number ${channel.shortcode}${business}.`,
      `Enter Account Number ${accountCode}.`,
      'Enter the amount shown on your invoice and your M-Pesa PIN.',
    ],
    requiresAccountReference: true,
    note: 'Use your account number exactly as shown so the payment is matched automatically.',
  };
}
