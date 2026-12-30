package com.logifast.orders;

import io.grpc.Server;
import io.grpc.ServerBuilder;

/**
 * TODO (Lab 1): Khởi động gRPC server trên port 50051, đăng ký ShipmentServiceImpl.
 *
 * Hint: dùng ServerBuilder.forPort(50051).addService(new ShipmentServiceImpl()).build().start();
 *       và blockUntilShutdown() như trong Code A PART 3.
 */
public class GrpcServer {
    public static void main(String[] args) throws Exception {
        int port = 50051;
        if (args.length > 0) {
            port = Integer.parseInt(args[0]);
        }

        // TODO: build server
        Server server = null;

        if (server == null) {
            throw new IllegalStateException("TODO: khởi tạo Server trong GrpcServer.main()");
        }

        server.start();
        System.out.println("gRPC server started on port " + port);
        server.awaitTermination();
    }
}
