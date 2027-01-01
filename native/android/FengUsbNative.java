package com.feng.usbaudio;

import java.nio.ByteBuffer;

/**
 * Package-stable JNI bridge to libfeng_usb_audio.so (Linux usbdevfs UAC1/UAC2 isochronous engine).
 * Fixed package name guarantees JNI symbol resolution across Lab, Public, Coexist, and custom bundle IDs.
 */
public final class FengUsbNative {
    private static volatile boolean loaded = false;
    private static volatile String loadError = "";

    static {
        try {
            System.loadLibrary("feng_usb_audio");
            loaded = true;
        } catch (Throwable t) {
            loaded = false;
            loadError = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
        }
    }

    private FengUsbNative() {}

    public static boolean isLoaded() {
        return loaded;
    }

    public static String getLoadError() {
        return loadError;
    }

    public static native long nativeCreate();
    public static native void nativeDestroy(long handle);
    public static native boolean nativeStart(
        long handle,
        int usbFd,
        int epAddr,
        int maxPacketSize,
        int sampleRate,
        int channels,
        int bitDepth,
        int subslotBytes,
        int packetPeriodUs,
        int feedbackEpAddr,
        int feedbackMaxPacket,
        boolean highSpeed
    );
    public static native void nativeStop(long handle);
    public static native void nativeFlush(long handle);
    public static native void nativeSetPaused(long handle, boolean paused);
    public static native void nativeMarkEos(long handle);
    public static native boolean nativeAwaitVolumeDrain(long handle);
    public static native void nativeSetVolume(long handle, float linearGain);
    public static native void nativeSetBalance(long handle, float leftGain, float rightGain);
    public static native void nativeSetTargetBufferMs(long handle, int ms);
    public static native void nativeSetTpdfDither(long handle, boolean enabled);
    public static native int nativeWritePcm(
        long handle,
        byte[] pcmBytes,
        int offset,
        int length,
        int srcRate,
        int srcChannels,
        int srcEncoding
    );
    public static native int nativeWritePcmDirect(
        long handle,
        ByteBuffer directBuf,
        int offset,
        int length,
        int srcRate,
        int srcChannels,
        int srcEncoding
    );
    public static native void nativeGetTelemetry(long handle, long[] out8);
}
