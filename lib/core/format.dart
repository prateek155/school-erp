import 'package:intl/intl.dart';

class Formatting {
  static String locale = 'en-IN';
  static String currency = 'INR';

  static void configure({String? localeCode, String? currencyCode}) {
    if (localeCode != null && localeCode.isNotEmpty) locale = localeCode;
    if (currencyCode != null && currencyCode.isNotEmpty) currency = currencyCode;
  }

  static String get _intlLocale => locale.replaceAll('-', '_');

  static DateTime? parseIso(String? iso) {
    if (iso == null || iso.length < 10) return null;
    final parts = iso.substring(0, 10).split('-');
    if (parts.length != 3) return null;
    final y = int.tryParse(parts[0]);
    final m = int.tryParse(parts[1]);
    final d = int.tryParse(parts[2]);
    if (y == null || m == null || d == null) return null;
    return DateTime(y, m, d);
  }

  static String toIso(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  static String todayIso() => toIso(DateTime.now());

  static String addDays(String iso, int n) {
    final d = parseIso(iso) ?? DateTime.now();
    return toIso(d.add(Duration(days: n)));
  }

  static int weekday(String iso) => (parseIso(iso) ?? DateTime.now()).weekday; // 1 = Mon .. 7 = Sun

  static String fmtDate(String? iso, {String style = 'medium'}) {
    final d = parseIso(iso);
    if (d == null) return '—';
    try {
      return switch (style) {
        'long' => DateFormat('EEEE, d MMMM y', _intlLocale).format(d),
        'short' => DateFormat('d MMM', _intlLocale).format(d),
        _ => DateFormat('d MMM y', _intlLocale).format(d),
      };
    } catch (_) {
      return iso!;
    }
  }

  static String fmtDateTime(String? iso) {
    if (iso == null || iso.isEmpty) return '—';
    final parsed = DateTime.tryParse(iso);
    if (parsed != null) {
      final local = parsed.isUtc ? parsed.toLocal() : parsed;
      try {
        return DateFormat('d MMM y, h:mm a', _intlLocale).format(local);
      } catch (_) {
        return DateFormat('d MMM y, hh:mm a').format(local);
      }
    }
    final d = fmtDate(iso);
    final time = iso.length >= 16 ? iso.substring(11, 16) : '';
    return time.isNotEmpty ? '$d, $time' : d;
  }

  static String fmtRelative(String iso) {
    final t = todayIso();
    if (iso == t) return 'Today';
    if (iso == addDays(t, 1)) return 'Tomorrow';
    if (iso == addDays(t, -1)) return 'Yesterday';
    return fmtDate(iso, style: 'short');
  }

  static String fmtMoney(num amount) {
    final sym = switch (currency) {
      'INR' => '₹',
      'USD' => '\$',
      'GBP' => '£',
      'AED' => 'AED ',
      _ => '$currency ',
    };
    try {
      return NumberFormat.currency(locale: _intlLocale, symbol: sym, decimalDigits: 0).format(amount);
    } catch (_) {
      return '$sym${amount.round()}';
    }
  }

  static int pct(num a, num b) => b == 0 ? 0 : ((a / b) * 100).round();

  static const List<String> dayNames = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
}
