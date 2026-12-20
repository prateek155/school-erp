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

  Future<dynamic> rpc(String method, List<dynamic> args, {String? bearerToken}) async {
    http.Response response;
    try {
      response = await _client
          .post(
            Uri.parse('$_base/api/rpc'),
            headers: {
              'Content-Type': 'application/json',
              if (bearerToken != null && bearerToken.isNotEmpty) 'Authorization': 'Bearer $bearerToken',
            },
            body: jsonEncode({'method': method, 'args': args}),
          )
          .timeout(const Duration(seconds: 25));
    } catch (_) {
      throw ApiException('invalid', 'Cannot reach the school server. Check that the API is running, then try again.');
    }

    Map<String, dynamic>? reply;
    try {
      reply = jsonDecode(response.body) as Map<String, dynamic>?;
    } catch (_) {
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
