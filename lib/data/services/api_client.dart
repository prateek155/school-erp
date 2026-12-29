import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import '../../core/config.dart';

class ApiException implements Exception {
  ApiException(this.code, this.message, [this.fields = const {}]);
  final String code;
  final String message;
  final Map<String, String> fields;

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({String? baseUrl, http.Client? client})
      : _base = baseUrl ?? AppConfig.resolvedApiBase(),
        _client = client ?? http.Client();

  String _base;
  final http.Client _client;

  String get baseUrl => _base;

  void setBaseUrl(String next) {
    final clean = next.trim().replaceAll(RegExp(r'/+$'), '');
    if (clean.isNotEmpty) _base = clean;
  }

  /// Sends a lightweight unauthenticated health probe to wake up sleeping cloud API instances early.
  Future<void> warmUp() async {
    try {
      await _client.get(Uri.parse('$_base/api/health')).timeout(const Duration(seconds: 4));
    } catch (_) {
      // Best-effort warmup only; normal RPC calls handle retries if still booting.
    }
  }

  static bool _isReadMethod(String method) {
    if (method == 'me' ||
        method == 'resolveSignInEmail' ||
        method == 'firebaseSignIn' ||
        method == 'reference' ||
        method == 'getStudent' ||
        method == 'examDetail' ||
        method == 'marksSheet' ||
        method == 'examResults' ||
        method == 'reportCard' ||
        method == 'studentAttendance' ||
        method == 'studentInvoices' ||
        method == 'timetable' ||
        method == 'attendanceOverview' ||
        method == 'attendanceRegister' ||
        method == 'classRoster' ||
        method == 'passwordResetTargets' ||
        method == 'schoolAudit' ||
        method == 'staffAttendanceReport' ||
        method == 'myStaffAttendance') {
      return true;
    }
    return method.startsWith('list') ||
        method.startsWith('platform') && !method.contains('Set') && !method.contains('Broadcast') && !method.contains('Create') && !method.contains('Reset') ||
        method.endsWith('Dashboard') ||
        method.endsWith('Overview');
  }

  Future<dynamic> rpc(String method, List<dynamic> args, {String? bearerToken}) async {
    final uri = Uri.parse('$_base/api/rpc');
    final headers = {
      'Content-Type': 'application/json',
      if (bearerToken != null && bearerToken.isNotEmpty) 'Authorization': 'Bearer $bearerToken',
    };
    final body = jsonEncode({'method': method, 'args': args});

    late http.Response response;
    const maxAttempts = 3;
    for (var attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        response = await _client
            .post(uri, headers: headers, body: body)
            .timeout(const Duration(seconds: 25));
        // Retry when a cloud proxy (e.g. Render cold start) responds 502/503/504 before Node handles the request.
        if ((response.statusCode == 502 || response.statusCode == 503 || response.statusCode == 504) &&
            attempt + 1 < maxAttempts) {
          await Future<void>.delayed(const Duration(milliseconds: 1500));
          continue;
        }
        break;
      } catch (e) {
        final canRetry = attempt + 1 < maxAttempts && (e is! TimeoutException || _isReadMethod(method));
        if (canRetry) {
          await Future<void>.delayed(const Duration(milliseconds: 1500));
          continue;
        }
        throw ApiException(
          'network',
          'Cannot reach the school server. If the server was sleeping, wait a few seconds and try again.',
        );
      }
    }

    Map<String, dynamic>? reply;
    try {
      reply = jsonDecode(response.body) as Map<String, dynamic>?;
    } catch (_) {
      if (response.statusCode >= 500) {
        throw ApiException('network', 'School server is waking up (${response.statusCode}). Please try again in a moment.');
      }
      throw ApiException('invalid', 'The school server returned an unreadable response (${response.statusCode}).');
    }
    if (reply == null) {
      throw ApiException('invalid', 'The school server returned an empty response (${response.statusCode}).');
    }
    if (reply['ok'] != true) {
      final err = (reply['error'] as Map<String, dynamic>?) ?? {};
      final rawFields = (err['fields'] as Map<String, dynamic>?) ?? {};
      final fields = rawFields.map((k, v) => MapEntry(k, v.toString()));
      throw ApiException(
        (err['code'] as String?) ?? 'invalid',
        (err['message'] as String?) ?? 'The request could not be completed.',
        fields,
      );
    }
    return reply['result'];
  }
}
