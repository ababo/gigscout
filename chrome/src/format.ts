export function format(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    if (!(key in vars)) {
      return `{${key}}`;
    }

    return String(vars[key]);
  });
}

export function formatLocalIsoDateTime(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const timezoneOffsetMinutes = -date.getTimezoneOffset();
  const sign = timezoneOffsetMinutes >= 0 ? "+" : "-";
  const absoluteOffsetMinutes = Math.abs(timezoneOffsetMinutes);
  const offsetHours = pad(Math.floor(absoluteOffsetMinutes / 60));
  const offsetMinutes = pad(absoluteOffsetMinutes % 60);

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${offsetHours}:${offsetMinutes}`;
}

export function appendThinkDirective(prompt: string, think = false): string {
  if (think === true) {
    return prompt;
  }

  return prompt.endsWith("/no_think") ? prompt : `${prompt}\n/no_think`;
}
