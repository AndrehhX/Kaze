// Interfaces del servicio RPC de la app de Discord (Android).
// Reproducen el contrato AIDL público que usa el SDK Social de Discord;
// el paquete coincide porque el descriptor de la interfaz viaja en el binder.
package com.discord.socialsdk.rpc;

interface IDiscordRpcCallback {
    void onFrame(String frame);
    void onClose(int code, String message);
}
