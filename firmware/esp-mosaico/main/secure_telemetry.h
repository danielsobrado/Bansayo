#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { SECURE_HEADER = 11, SECURE_NONCE = 12, SECURE_CHALLENGE = 16,
       SECURE_COUNTER = 8, SECURE_TAG = 16, SECURE_MAX_PAYLOAD = 128,
       SECURE_MAX_PACKET = SECURE_HEADER + SECURE_NONCE + SECURE_CHALLENGE +
                           SECURE_COUNTER + SECURE_MAX_PAYLOAD + SECURE_TAG,
       SECURE_CHALLENGE_PACKET = SECURE_HEADER + SECURE_NONCE + SECURE_CHALLENGE + SECURE_TAG,
       SECURE_DISCOVERY_PACKET = SECURE_HEADER + SECURE_NONCE + 4 + SECURE_TAG,
       SECURE_MIGRATION_PACKET = SECURE_CHALLENGE_PACKET + SECURE_NONCE + 4 };

bool secure_telemetry_init(const uint8_t key[32], const uint8_t mac[6], uint8_t sensor);
bool secure_telemetry_accept_challenge(const uint8_t *packet, size_t size);
bool secure_telemetry_encode(const uint8_t *payload, size_t size, uint8_t *out, size_t *written);

bool secure_telemetry_discovery(uint8_t *out, size_t *written);
bool secure_telemetry_accept_migration(const uint8_t *packet, size_t size, const uint8_t address[4]);
