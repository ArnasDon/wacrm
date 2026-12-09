import { describe, expect, it } from 'vitest';
import { availableSlots } from './availability';

function at(time: string) {
  return Date.parse(`2030-07-01T${time}:00-03:00`);
}
function interval(start: string, end: string) {
  return { start: at(start), end: at(end) };
}
const firstDay = {
  horizon: interval('08:00', '18:00'),
  opening: [interval('09:00', '12:00'), interval('13:00', '17:00')],
  busy: [],
  durationMinutes: 60,
  stepMinutes: 60,
};

describe('agenda slots for one professional', () => {
  it('honors working windows and keeps the lunch break free', () => {
    expect(availableSlots(firstDay)).toEqual([
      interval('09:00', '10:00'),
      interval('10:00', '11:00'),
      interval('11:00', '12:00'),
      interval('13:00', '14:00'),
      interval('14:00', '15:00'),
      interval('15:00', '16:00'),
      interval('16:00', '17:00'),
    ]);
  });

  it('removes busy intervals but allows appointments at either boundary', () => {
    const result = availableSlots({
      ...firstDay,
      busy: [
        interval('15:30', '16:05'),
        interval('10:00', '11:00'),
        interval('15:00', '16:00'),
      ],
    });
    expect(result).toEqual([
      interval('09:00', '10:00'),
      interval('11:00', '12:00'),
      interval('13:00', '14:00'),
      interval('14:00', '15:00'),
    ]);
  });

  it('preserves the opening grid when the horizon starts partway through a window', () => {
    expect(
      availableSlots({ ...firstDay, horizon: interval('09:30', '11:30') })
    ).toEqual([interval('10:00', '11:00')]);
  });

  it('uses the resolved instants, including when offsets on adjacent days differ', () => {
    const opening = [
      {
        start: Date.parse('2030-03-09T09:00:00-05:00'),
        end: Date.parse('2030-03-09T10:00:00-05:00'),
      },
      {
        start: Date.parse('2030-03-10T09:00:00-04:00'),
        end: Date.parse('2030-03-10T10:00:00-04:00'),
      },
    ];
    expect(
      availableSlots({
        ...firstDay,
        horizon: { start: opening[0].start, end: opening[1].end },
        opening,
      })
    ).toEqual(opening);
  });

  it('returns no slots when closed or when the duration exceeds the window', () => {
    expect(availableSlots({ ...firstDay, opening: [] })).toEqual([]);
    expect(availableSlots({ ...firstDay, durationMinutes: 241 })).toEqual([]);
  });

  it('rejects invalid ranges, ambiguous hours, and excessively broad requests', () => {
    expect(() => availableSlots({ ...firstDay, stepMinutes: 0 })).toThrow(
      RangeError
    );
    expect(() =>
      availableSlots({ ...firstDay, busy: [{ start: 1, end: 1 }] })
    ).toThrow(RangeError);
    expect(() =>
      availableSlots({
        ...firstDay,
        opening: [interval('09:00', '11:00'), interval('10:00', '12:00')],
      })
    ).toThrow(RangeError);
    expect(() =>
      availableSlots({
        ...firstDay,
        horizon: { start: 0, end: 32 * 86_400_000 },
      })
    ).toThrow(RangeError);
  });
});
