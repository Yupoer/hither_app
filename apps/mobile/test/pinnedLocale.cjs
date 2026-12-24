const SystemDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function DateTimeFormat(locales, options) {
  return new SystemDateTimeFormat(locales ?? 'en-US', options);
};
Intl.DateTimeFormat.prototype = SystemDateTimeFormat.prototype;
Intl.DateTimeFormat.supportedLocalesOf = SystemDateTimeFormat.supportedLocalesOf;
