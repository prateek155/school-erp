class ParsedSheet {
  ParsedSheet({required this.headers, required this.rows, required this.delimiter});
  final List<String> headers;
  final List<Map<String, String>> rows;
  final String delimiter;
}

class CsvUtil {
  static String _pickDelimiter(String firstLine) {
    final tabs = '\t'.allMatches(firstLine).length;
    final commas = ','.allMatches(firstLine).length;
    return tabs > commas ? '\t' : ',';
  }

  static ParsedSheet parseSheet(String text) {
    final clean = text.startsWith('\uFEFF') ? text.substring(1) : text;
    if (clean.trim().isEmpty) return ParsedSheet(headers: [], rows: [], delimiter: ',');
    final firstBreak = clean.indexOf('\n');
    final firstLine = firstBreak == -1 ? clean : clean.substring(0, firstBreak);
    final delimiter = _pickDelimiter(firstLine);

    final records = <List<String>>[];
    final field = StringBuffer();
    var row = <String>[];
    var quoted = false;

    for (var i = 0; i < clean.length; i++) {
      final ch = clean[i];
      if (quoted) {
        if (ch == '"') {
          if (i + 1 < clean.length && clean[i + 1] == '"') {
            field.write('"');
            i++;
          } else {
            quoted = false;
          }
        } else {
          field.write(ch);
        }
        continue;
      }
      if (ch == '"') {
        quoted = true;
      } else if (ch == delimiter) {
        row.add(field.toString());
        field.clear();
      } else if (ch == '\n') {
        row.add(field.toString());
        records.add(row);
        row = [];
        field.clear();
      } else if (ch != '\r') {
        field.write(ch);
      }
    }
    if (field.isNotEmpty || row.isNotEmpty) {
      row.add(field.toString());
      records.add(row);
    }

    final meaningful = records.where((r) => r.any((c) => c.trim().isNotEmpty)).toList();
    if (meaningful.isEmpty) return ParsedSheet(headers: [], rows: [], delimiter: delimiter);

    final headers = <String>[];
    for (var i = 0; i < meaningful[0].length; i++) {
      final h = meaningful[0][i].trim();
      headers.add(h.isEmpty ? 'Column ${i + 1}' : h);
    }
    final rows = <Map<String, String>>[];
    for (var r = 1; r < meaningful.length; r++) {
      final cells = meaningful[r];
      final map = <String, String>{};
      for (var c = 0; c < headers.length; c++) {
        map[headers[c]] = (c < cells.length ? cells[c] : '').trim();
      }
      rows.add(map);
    }
    return ParsedSheet(headers: headers, rows: rows, delimiter: delimiter);
  }

  static String headerKey(String s) => s.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'), '');

  static ({Map<String, String> columns, List<String> missing}) mapColumns(
    List<String> headers,
    Map<String, List<String>> aliases,
  ) {
    final lookup = <String, String>{};
    for (final h in headers) {
      lookup[headerKey(h)] = h;
    }
    final columns = <String, String>{};
    final missing = <String>[];
    for (final entry in aliases.entries) {
      String? found;
      for (final alias in entry.value) {
        found = lookup[headerKey(alias)];
        if (found != null) break;
      }
      if (found != null) {
        columns[entry.key] = found;
      } else {
        missing.add(entry.key);
      }
    }
    return (columns: columns, missing: missing);
  }

  static String _csvCell(Object? value) {
    var s = value?.toString() ?? '';
    // Guard against spreadsheet CSV formula injection (=, +, -, @, tab, CR).
    if (s.isNotEmpty && RegExp(r'^[=+\-@\t\r]').hasMatch(s.trimLeft())) {
      s = "'$s";
    }
    if (s.contains(',') || s.contains('"') || s.contains('\n') || s.contains('\r')) {
      return '"${s.replaceAll('"', '""')}"';
    }
    return s;
  }

  static String toCsv(List<Map<String, dynamic>> rows) {
    if (rows.isEmpty) return '';
    final heads = <String>[];
    final seen = <String>{};
    for (final r in rows) {
      for (final k in r.keys) {
        if (seen.add(k)) heads.add(k);
      }
    }
    final lines = <String>[
      heads.map(_csvCell).join(','),
      for (final r in rows) heads.map((h) => _csvCell(r[h] ?? '')).join(','),
    ];
    return lines.join('\n');
  }
}
