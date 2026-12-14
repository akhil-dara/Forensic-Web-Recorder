# Realtime protocol decoding

The case event journal is the source record. A decoder adds a searchable interpretation and must never replace or rewrite the captured transport events.

## Meteor DDP

Meteor's Distributed Data Protocol carries method calls, subscriptions, and live data updates. Current Meteor transports commonly carry DDP over WebSocket; SockJS can fall back to HTTP polling. The recorder captures WebSocket handshake and frame events through Chromium's Network domain. `lib/protocol-decoders/ddp.js` recognizes common DDP JSON message types in complete text frames and appends `protocol-message` events with the source request ID, direction, timestamp, and interpreted fields.

The raw WebSocket frame remains adjacent in the event journal. Decoding is intentionally best effort: JSON-shaped messages are not proof of DDP, EJSON values are not fully converted, compressed/binary frames are not decoded, and DDP carried in SockJS polling requests or responses is not yet decoded. HTTP polling bodies can still be present as response-body artifacts when the selected capture policy and Chromium expose them.

Decoded messages may contain application data, identifiers, and method arguments. Treat them as sensitive evidence. A decoder should preserve unknown fields and report parse failures without discarding the source bytes. Future protocol decoders should use this same derived-event model and record decoder name/version.

For protocol background, see [Meteor's DDP transport documentation](https://docs.meteor.com/performance/ddp-transport.html) and [DDP API](https://docs.meteor.com/api/meteor.html).
