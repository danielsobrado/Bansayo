#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>

enum { PAIRING_KEY_BYTES = 32, PAIRING_NONCE_BYTES = 12, PAIRING_TAG_BYTES = 16,
       PAIRING_OVERHEAD = PAIRING_NONCE_BYTES + PAIRING_TAG_BYTES, PAIRING_AP_PASSWORD_BYTES = 25 };

void pairing_wipe(void *data, size_t size);
bool pairing_decrypt(const uint8_t key[PAIRING_KEY_BYTES], const uint8_t *packet, size_t size,
                     uint8_t *out, size_t capacity, size_t *written);
bool pairing_encrypt_reply(const uint8_t key[PAIRING_KEY_BYTES], const uint8_t request_nonce[PAIRING_NONCE_BYTES],
                           uint8_t *out, size_t capacity, size_t *written);

bool pairing_ap_password(const uint8_t key[PAIRING_KEY_BYTES], char out[PAIRING_AP_PASSWORD_BYTES]);
