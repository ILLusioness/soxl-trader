export type EtClock = {
  date: string;
  weekday: string;
  minutes: number;
};

export function etClock(now = new Date()): EtClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = Number(pick("hour"));
  const minute = Number(pick("minute"));
  return {
    date: `${pick("year")}-${pick("month")}-${pick("day")}`,
    weekday: pick("weekday"),
    minutes: hour * 60 + minute,
  };
}

export function inOrderWindow(
  clock: EtClock,
  start: string,
  end: string
): boolean {
  if (clock.weekday === "Sat" || clock.weekday === "Sun") return false;
  const toMinutes = (value: string) => {
    const [hour, minute] = value.split(":").map(Number);
    return hour * 60 + minute;
  };
  return clock.minutes >= toMinutes(start) && clock.minutes < toMinutes(end);
}
