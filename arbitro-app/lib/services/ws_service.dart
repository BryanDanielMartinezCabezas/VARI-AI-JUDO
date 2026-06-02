import 'dart:async';
import 'dart:convert';
import 'package:web_socket_channel/web_socket_channel.dart';

class WsService {
  static final WsService _instance = WsService._();
  factory WsService() => _instance;
  WsService._();

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _sub;
  final _controller = StreamController<Map<String, dynamic>>.broadcast();

  Stream<Map<String, dynamic>> get stream => _controller.stream;
  bool get isConnected => _channel != null;

  String? serverIp;
  String? nombre;
  String? tatami;

  Future<void> connect(
      String ip, String arbitroNombre, String tatamiNombre) async {
    await disconnect();

    serverIp = ip;
    nombre = arbitroNombre;
    tatami = tatamiNombre;

    final uri = Uri.parse(
        'ws://$ip:8000/ws/arbitro/${Uri.encodeComponent(arbitroNombre)}');
    _channel = WebSocketChannel.connect(uri);

    try {
      await _channel!.ready;
    } catch (e) {
      _channel = null;
      rethrow;
    }

    _sub = _channel!.stream.listen(
      (data) {
        try {
          final json = jsonDecode(data as String) as Map<String, dynamic>;
          _controller.add(json);
        } catch (_) {}
      },
      onError: (e) =>
          _controller.add({'tipo': '_error', 'msg': e.toString()}),
      onDone: () => _controller.add({'tipo': '_disconnected'}),
    );
  }

  void send(Map<String, dynamic> data) {
    _channel?.sink.add(jsonEncode(data));
  }

  Future<void> disconnect() async {
    await _sub?.cancel();
    _sub = null;
    await _channel?.sink.close();
    _channel = null;
    serverIp = null;
    nombre = null;
    tatami = null;
  }
}
