/**
 * TODO (Lab 2): Node.js gRPC client — unary call GetShipment.
 *
 * Hint:
 *   - Load shipment.proto bằng @grpc/proto-loader (xem Code B PART 3).
 *   - Tạo client = new proto.logifast.shipment.ShipmentService('localhost:50051',
 *       grpc.credentials.createInsecure())
 *   - Gọi client.getShipment(shipment, callback)
 */

const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const path = require('path');

const PROTO_PATH = path.resolve(__dirname, '../proto/shipment.proto');

const packageDef = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
  includeDirs: [path.resolve(__dirname, '../proto')]
});

const proto = grpc.loadPackageDefinition(packageDef).logifast.shipment;

function main() {
  const client = new proto.ShipmentService(
    'localhost:50051',
    grpc.credentials.createInsecure()
  );

  const shipment = {
    shipment_id: 'ship_123',
    origin: 'HCM',
    destination: 'HAN',
    weight: 12.5
  };

  // TODO: gọi unary GetShipment
  // client.getShipment(shipment, (err, response) => {
  //   if (err) { console.error('Error:', err.code, err.details); return; }
  //   console.log('Shipment:', response);
  // });

  console.log('TODO: implement unary call');
}

if (require.main === module) {
  main();
}

module.exports = { proto };
