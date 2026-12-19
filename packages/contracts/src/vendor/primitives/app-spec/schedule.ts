// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const weekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const longestMonths = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The values that one field of a schedule names, such as `1,5-9/2`. Undefined when it is no field. */
function valuesOf(field: string, least: number, most: number, names: readonly string[] = []): Set<number> | undefined {
  const numberOf = (text: string): number => {
    const named = names.indexOf(text.toLowerCase());
    return named >= 0 ? least + named : /^[0-9]+$/.test(text) ? Number(text) : NaN;
  };
  const values = new Set<number>();
  for (const part of field.split(',').filter(text => text !== '')) {
    const [range = '', width, ...rest] = part.split('/');
    const [first = '', last, ...more] = range.split('-');
    const every = width === undefined ? 1 : /^[0-9]+$/.test(width) ? Number(width) : 0;
    const start = range === '*' ? least : numberOf(first);
    const end = last !== undefined ? numberOf(last) : range === '*' || width !== undefined ? most : start;
    if (rest.length || more.length || every < 1 || !(start >= least && start <= end && end <= most)) return undefined;
    for (let value = start; value <= end; value += every) values.add(value);
  }
  return values.size ? values : undefined;
}

/** What is wrong with a schedule of five fields, or what makes it run more than once in an hour. */
export function judgeSchedule(text: string): 'invalid' | 'frequent' | 'hourly' {
  const fields = text.trim().split(/\s+/);
  const [minute = '', hour = '', day = '', month = '', weekday = ''] = fields;
  const minutes = valuesOf(minute, 0, 59);
  const days = valuesOf(day, 1, 31);
  const inMonths = valuesOf(month, 1, 12, months);
  const correct = fields.length === 5 && valuesOf(hour, 0, 23) && valuesOf(weekday, 0, 7, weekdays);
  if (!correct || !minutes || !days || !inMonths) return 'invalid';
  // A day such as 31 February never comes. If a weekday is named too, the schedule also runs on that one.
  const comes = weekday !== '*' || [...inMonths].some(at => [...days].some(value => value <= longestMonths[at - 1]!));
  // With two minutes in an hour the runs lie closer together than an hour, with one they never do.
  return minutes.size > 1 && comes ? 'frequent' : 'hourly';
}
