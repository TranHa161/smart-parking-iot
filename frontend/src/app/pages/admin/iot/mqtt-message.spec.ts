import { MqttMessage } from '../../../models/gate.models';
import { describeMqtt, toMqttRows } from './mqtt-message';

describe('MQTT messages', () => {
  const up = (id: number, payload: string): MqttMessage =>
    ({ id, time: '', direction: 'UP', source: 'MQTT', topic: 'parking/gate/up', payload });

  it('explains both SLOTS formats and gate commands', () => {
    expect(describeMqtt(up(1, 'SLOTS:0,1,2'))).toBe('Ô 1 trống · Ô 2 giữ chỗ · Ô 3 có xe');
    expect(describeMqtt(up(1, 'SLOTS:0,2;18,999'))).toBe('Ô 1 trống (18 cm) · Ô 2 có xe (lỗi đo)');
    expect(describeMqtt(up(1, 'RFID:A473C441'))).toBe('Quẹt thẻ A473C441');
    expect(describeMqtt({ topic: 'parking/gate/down', payload: 'OPEN_GATE' })).toBe('Mở barrier');
    expect(describeMqtt({ topic: 'parking/gate/status', payload: 'offline' })).toBe('ESP32 mất kết nối');
  });

  it('merges only consecutive identical sensor reports', () => {
    const rows = toMqttRows([up(5, 'SLOTS:0,0,0'), up(4, 'SLOTS:0,0,0'), up(3, 'RFID:AA'), up(2, 'RFID:AA'), up(1, 'SLOTS:0,0,0')]);
    expect(rows.map(r => [r.id, r.repeat])).toEqual([[5, 2], [3, 1], [2, 1], [1, 1]]);
  });
});
