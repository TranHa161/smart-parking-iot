import { MqttMessage } from '../../../models/gate.models';

const SLOT_STATES: Record<string, string> = { '0': 'trống', '1': 'giữ chỗ', '2': 'có xe' };

/** Diễn giải một bản tin giao thức mạch ↔ máy chủ thành câu dễ hiểu. */
export function describeMqtt({ topic, payload }: Pick<MqttMessage, 'topic' | 'payload'>): string {
  if (topic.endsWith('/status')) {
    return payload.toLowerCase() === 'online' ? 'ESP32 đã kết nối' : 'ESP32 mất kết nối';
  }
  if (topic.endsWith('/barrier_cmd')) return 'Lệnh barrier cho bộ giả lập';
  if (topic.endsWith('/led_cmd')) return 'Lệnh đèn cho bộ giả lập';

  const at = payload.indexOf(':');
  const command = at < 0 ? payload : payload.slice(0, at);
  const value = at < 0 ? '' : payload.slice(at + 1);

  switch (command) {
    case 'SLOTS': {
      const [states, distances] = value.split(';').map(part => part.split(','));
      return states
        .map((state, i) => {
          const distance = distances?.[i];
          const measured = distance === undefined ? '' : distance === '999' ? ' (lỗi đo)' : ` (${distance} cm)`;
          return `Ô ${i + 1} ${SLOT_STATES[state] ?? state}${measured}`;
        })
        .join(' · ');
    }
    case 'RFID': return `Quẹt thẻ ${value}`;
    case 'BOOT': return 'STM32 vừa khởi động';
    case 'OPEN_GATE': return 'Mở barrier';
    case 'DENY': return 'Từ chối thẻ';
    case 'SCAN_OK': return 'Đã nhận thẻ';
    case 'SYNC': return 'Yêu cầu mạch gửi lại trạng thái';
    case 'FEE': return `Hiện phí ${value} lên LCD`;
    case 'RESERVE': return `Đánh dấu giữ chỗ ô ${value}`;
    case 'CANCEL': return `Bỏ giữ chỗ ô ${value}`;
    default: return 'Bản tin khác';
  }
}

export interface MqttRow extends MqttMessage {
  text: string;
  /** Số bản tin giống hệt liên tiếp được gộp vào dòng này */
  repeat: number;
}

/** Gộp các bản tin định kỳ giống nhau để không che mất bản tin quan trọng. */
export function toMqttRows(messages: MqttMessage[]): MqttRow[] {
  const rows: MqttRow[] = [];
  for (const message of messages) {
    const last = rows[rows.length - 1];
    if (last && last.topic === message.topic && last.payload === message.payload &&
        last.direction === message.direction && message.payload.startsWith('SLOTS:')) {
      last.repeat++;
    } else {
      rows.push({ ...message, text: describeMqtt(message), repeat: 1 });
    }
  }
  return rows;
}
