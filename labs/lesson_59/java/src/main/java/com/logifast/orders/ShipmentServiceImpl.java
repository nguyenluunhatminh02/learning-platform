package com.logifast.orders;

import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import com.logifast.shipment.ShipmentOuterClass.Shipment;
import com.logifast.shipment.ShipmentOuterClass.TrackRequest;
import com.logifast.shipment.ShipmentOuterClass.LocationUpdate;
import com.logifast.shipment.ShipmentOuterClass.ImportRequest;
import com.logifast.shipment.ShipmentOuterClass.ImportResponse;
import com.logifast.shipment.ShipmentOuterClass.ValidateRequest;
import com.logifast.shipment.ShipmentOuterClass.ValidateResponse;
import com.logifast.shipment.ShipmentServiceGrpc;

/**
 * TODO (Lab 1): Triển khai 4 RPC patterns cho ShipmentService.
 *
 * Hint:
 *  - Unary:         GetShipment → trả về Shipment cố định (hoặc NOT_FOUND nếu không có).
 *  - Server stream: TrackLocation → gửi 5-10 LocationUpdate mỗi 200ms, rồi onCompleted.
 *  - Client stream: ImportShipments → đếm số request, trả ImportResponse tổng kết.
 *  - Bidi stream:   ValidateShipments → với mỗi ValidateRequest trả về ValidateResponse.
 *
 * Lưu ý: shipment.proto không bật java_multiple_files, nên các message class nằm
 * lồng trong ShipmentOuterClass (vd: ShipmentOuterClass.Shipment).
 * Tham khảo Code A PART 3 của lesson_59 (OrderServiceImpl).
 */
public class ShipmentServiceImpl extends ShipmentServiceGrpc.ShipmentServiceImplBase {

    @Override
    public void getShipment(Shipment request, StreamObserver<Shipment> responseObserver) {
        // TODO: implement unary
        responseObserver.onError(
            Status.UNIMPLEMENTED.withDescription("TODO: getShipment").asRuntimeException());
    }

    @Override
    public void trackLocation(TrackRequest request,
                              StreamObserver<LocationUpdate> responseObserver) {
        // TODO: implement server streaming
        responseObserver.onError(
            Status.UNIMPLEMENTED.withDescription("TODO: trackLocation").asRuntimeException());
    }

    @Override
    public StreamObserver<ImportRequest> importShipments(
            final StreamObserver<ImportResponse> responseObserver) {
        // TODO: implement client streaming
        return new StreamObserver<ImportRequest>() {
            @Override public void onNext(ImportRequest value) { /* TODO: count */ }
            @Override public void onError(Throwable t) { /* TODO */ }
            @Override public void onCompleted() {
                responseObserver.onError(
                    Status.UNIMPLEMENTED.withDescription("TODO: importShipments")
                        .asRuntimeException());
            }
        };
    }

    @Override
    public StreamObserver<ValidateRequest> validateShipments(
            final StreamObserver<ValidateResponse> responseObserver) {
        // TODO: implement bidirectional streaming
        return new StreamObserver<ValidateRequest>() {
            @Override public void onNext(ValidateRequest value) { /* TODO: validate */ }
            @Override public void onError(Throwable t) { /* TODO */ }
            @Override public void onCompleted() {
                responseObserver.onError(
                    Status.UNIMPLEMENTED.withDescription("TODO: validateShipments")
                        .asRuntimeException());
            }
        };
    }
}
