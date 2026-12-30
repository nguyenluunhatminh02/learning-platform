package com.logifast.orders;

import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.StatusRuntimeException;
import com.logifast.shipment.ShipmentOuterClass.Shipment;
import com.logifast.shipment.ShipmentOuterClass.TrackRequest;
import com.logifast.shipment.ShipmentOuterClass.LocationUpdate;
import com.logifast.shipment.ShipmentServiceGrpc;

import java.util.concurrent.TimeUnit;

/**
 * TODO (Lab 1 + Lab 2): gRPC client gọi ShipmentService.
 *
 * Hint: tạo ManagedChannel, blockingStub, rồi thử 4 RPC patterns.
 */
public class GrpcClient {
    public static void main(String[] args) throws Exception {
        String host = "localhost";
        int port = 50051;

        ManagedChannel channel = ManagedChannelBuilder.forAddress(host, port)
            .usePlaintext()
            .build();

        ShipmentServiceGrpc.ShipmentServiceBlockingStub blockingStub =
            ShipmentServiceGrpc.newBlockingStub(channel);

        try {
            // TODO: gọi unary GetShipment
            // Shipment response = blockingStub.withDeadlineAfter(2, TimeUnit.SECONDS)
            //     .getShipment(Shipment.newBuilder().setShipmentId("ship_123").build());
            // System.out.println("Shipment: " + response.getShipmentId());

            // TODO: gọi server streaming TrackLocation
            // Iterator<LocationUpdate> updates = blockingStub
            //     .trackLocation(TrackRequest.newBuilder().setShipmentId("ship_123").build());
            // while (updates.hasNext()) {
            //   LocationUpdate u = updates.next();
            //   System.out.println("Location: " + u.getLatitude() + ", " + u.getLongitude());
            // }

            System.out.println("TODO: implement client calls");
        } catch (StatusRuntimeException e) {
            System.err.println("RPC failed: " + e.getStatus());
        } finally {
            channel.shutdown().awaitTermination(5, TimeUnit.SECONDS);
        }
    }
}
