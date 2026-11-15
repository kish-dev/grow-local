function pad(value) {
  return String(value).padStart(2, "0");
}

function assertDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid date: ${date}`);
  }
}

function formatDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function todayIso() {
  return formatDate(new Date());
}

function parseLocalDate(value) {
  assertDate(value);
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function addDays(date, days) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function addDaysIso(dateValue, amount) {
  return formatDate(addDays(parseLocalDate(dateValue), amount));
}

function addWeeksIso(dateValue, amount) {
  return addDaysIso(dateValue, amount * 7);
}

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function addMonthsIso(dateValue, amount) {
  const date = parseLocalDate(dateValue);
  const targetYear = date.getFullYear();
  const targetMonth = date.getMonth() + amount;
  const firstOfTarget = new Date(targetYear, targetMonth, 1);
  const day = Math.min(date.getDate(), daysInMonth(firstOfTarget.getFullYear(), firstOfTarget.getMonth()));
  return formatDate(new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth(), day));
}

function monthId(dateValue) {
  assertDate(dateValue);
  return dateValue.slice(0, 7);
}

function monthDates(dateValue) {
  const date = parseLocalDate(dateValue);
  const cursor = new Date(date.getFullYear(), date.getMonth(), 1);
  const dates = [];
  while (cursor.getMonth() === date.getMonth()) {
    dates.push(formatDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function startOfIsoWeek(dateValue) {
  const date = typeof dateValue === "string" ? parseLocalDate(dateValue) : new Date(dateValue);
  const day = date.getDay() || 7;
  return addDays(date, 1 - day);
}

function isoWeekId(dateValue) {
  const date = typeof dateValue === "string" ? parseLocalDate(dateValue) : new Date(dateValue);
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((target - yearStart) / 86400000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${pad(weekNo)}`;
}

function datesInIsoWeek(dateValue) {
  const start = startOfIsoWeek(dateValue);
  return Array.from({ length: 7 }, (_, index) => formatDate(addDays(start, index)));
}

function periodRange(kind, dateValue) {
  if (kind === "week") {
    const dates = datesInIsoWeek(dateValue);
    return {
      id: isoWeekId(dateValue),
      startDate: dates[0],
      endDate: dates[dates.length - 1]
    };
  }
  if (kind === "month") {
    const dates = monthDates(dateValue);
    return {
      id: monthId(dateValue),
      startDate: dates[0],
      endDate: dates[dates.length - 1]
    };
  }
  throw new Error(`Invalid period kind: ${kind}`);
}

module.exports = {
  addDaysIso,
  addMonthsIso,
  addWeeksIso,
  assertDate,
  datesInIsoWeek,
  formatDate,
  isoWeekId,
  monthDates,
  monthId,
  parseLocalDate,
  periodRange,
  todayIso
};
