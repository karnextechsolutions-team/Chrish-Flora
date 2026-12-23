import {publicOrderNumber} from './pos-receipt';
/**
 * Notify.lk SMS Notification System
 * https://app.notify.lk/api/v1/send
 * Fire-and-forget: NEVER crashes checkout flow
 */

interface OrderSMSData {
  orderId: string;
  customerName: string;
  customerPhone: string;
  totalAmount: number;
  fulfillmentMethod: string;
  paymentMethod?: string;
  deliveryDate?: string | null;
  deliveryTime?: string | null;
}

function formatSMSMessage(data: OrderSMSData): string {
  const shortId = publicOrderNumber(data.orderId)||'Pending';

  const schedule = data.deliveryDate
    ? `${data.fulfillmentMethod === 'Delivery'
      ? 'Delivery' : 'Pickup'}: ${data.deliveryDate}${data.deliveryTime ? ` @ ${data.deliveryTime}` : ''}`
    : data.fulfillmentMethod;

  return `CHRISH FLORA - NEW ORDER!
ID: #${shortId}
Customer: ${data.customerName}
Phone: ${data.customerPhone}
Amount: LKR ${data.totalAmount.toLocaleString()}
Payment: ${data.paymentMethod || 'Cash'}
${schedule}
Time: ${new Date().toLocaleString('en-LK', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })}`;
}

export async function sendAdminSMS(
  data: OrderSMSData
): Promise<void> {
  try {
    const userId = process.env.NOTIFY_USER_ID;
    const apiKey = process.env.NOTIFY_API_KEY;
    const adminPhone = process.env.ADMIN_PHONE_NUMBER;

    if (!userId || !apiKey || !adminPhone) {
      console.log('SMS skipped: credentials not configured');
      return;
    }

    const message = formatSMSMessage(data);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const response = await fetch('https://app.notify.lk/api/v1/send', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        user_id: userId,
        api_key: apiKey,
        sender_id: 'NotifyDEMO',
        to: adminPhone,
        message: message,
      }),
    });

    clearTimeout(timeout);

    const result = await response.json().catch(() => ({}));

    if (response.ok && result.status === 'success') {
      console.log(`✅ SMS sent for order #${publicOrderNumber(data.orderId)||'Pending'}`);
    } else {
      console.warn('⚠️ SMS failed:', result);
    }

  } catch (error: any) {
    if (error.name === 'AbortError') {
      console.warn('SMS timed out after 15s (non-critical)');
    } else {
      console.warn('SMS error (non-critical):', error.message);
    }
  }
}