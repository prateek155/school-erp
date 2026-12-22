import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

Future<bool> downloadCsvFile(String filename, String csvContent) async {
  try {
    final doc = globalContext['document'];
    final urlApi = globalContext['URL'];
    final blobCtor = globalContext['Blob'];
    if (doc == null || urlApi == null || blobCtor == null) return false;
    final bomCsv = '\uFEFF$csvContent';
    final base64Str = base64Encode(utf8.encode(bomCsv));
    final a = (doc as JSObject).callMethodVarArgs<JSObject>('createElement'.toJS, ['a'.toJS]);
    a['href'] = 'data:text/csv;charset=utf-8;base64,$base64Str'.toJS;
    a['download'] = filename.toJS;
    a['style'] = 'display:none'.toJS;
    final body = (doc)['body'];
    if (body != null && body.isA<JSObject>()) {
      (body as JSObject).callMethodVarArgs<JSAny?>('appendChild'.toJS, [a]);
      a.callMethodVarArgs<JSAny?>('click'.toJS, const []);
      (body).callMethodVarArgs<JSAny?>('removeChild'.toJS, [a]);
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}
