/**
 * TODO (Lab 2): Node.js gRPC client — server streaming TrackLocation.
 *
 * Hint: dùng call.on('data', ...) / 'end' / 'error' như Code B PART 3.
 */

const { proto } = require('./client');
const grpc = require('@grpc/grpc-js');

function main() {
  const client = new proto.ShipmentService(
    'localhost:50051',
    grpc.credentials.createInsecure()
  );

  const call = client.trackLocation({ shipment_id: 'ship_123' });

  // TODO: handle stream events
  // call.on('data', (update) => console.log('Location:', update));
  // call.on('end', () => console.log('Stream ended'));
  // call.on('error', (err) => console.error('Stream error:', err.code, err.details));

  console.log('TODO: implement server streaming');
}

if (require.main === module) {
  main();
}
