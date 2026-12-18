import 'dart:js_interop';
import 'dart:js_interop_unsafe';

Future<void> ensureWebFcmServiceWorker({
  required String apiKey,
  required String projectId,
  required String senderId,
  required String appId,
}) async {
  try {
    final nav = globalContext['navigator'];
    if (nav == null || !nav.isA<JSObject>()) return;
    final sw = (nav as JSObject)['serviceWorker'];
    if (sw == null || !sw.isA<JSObject>()) return;
    final query = Uri(queryParameters: {
      'apiKey': apiKey,
      'projectId': projectId,
      'senderId': senderId,
      'appId': appId,
    }).query;
    final scriptUrl = 'firebase-messaging-sw.js?$query';
    final promise = (sw as JSObject).callMethodVarArgs<JSPromise>('register'.toJS, [scriptUrl.toJS]);
    await promise.toDart;
  } catch (_) {
    // Non-blocking fallback if service workers are restricted in the browser context.
  }
}
