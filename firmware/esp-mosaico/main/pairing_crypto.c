#include "pairing_crypto.h"
#include "esp_random.h"
#include "psa/crypto.h"
#include <string.h>
#include <stdio.h>

static const uint8_t request_aad[] = "bansayo.sensor.setup.v1.request";
static const uint8_t reply_aad[] = "bansayo.sensor.setup.v1.reply";

void pairing_wipe(void *data, size_t size)
{
    volatile uint8_t *p = data;
    while (size--) *p++ = 0;
}

static psa_status_t import_key(const uint8_t key[PAIRING_KEY_BYTES], psa_key_usage_t usage, psa_key_id_t *id)
{
    psa_status_t status = psa_crypto_init();
    if (status != PSA_SUCCESS) return status;
    psa_key_attributes_t attributes = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_type(&attributes, PSA_KEY_TYPE_AES);
    psa_set_key_bits(&attributes, PAIRING_KEY_BYTES * 8);
    psa_set_key_algorithm(&attributes, PSA_ALG_GCM);
    psa_set_key_usage_flags(&attributes, usage);
    status = psa_import_key(&attributes, key, PAIRING_KEY_BYTES, id);
    psa_reset_key_attributes(&attributes);
    return status;
}

bool pairing_decrypt(const uint8_t key[PAIRING_KEY_BYTES], const uint8_t *packet, size_t size,
                     uint8_t *out, size_t capacity, size_t *written)
{
    if (size <= PAIRING_OVERHEAD || size - PAIRING_OVERHEAD > capacity) return false;
    psa_key_id_t id = 0;
    if (import_key(key, PSA_KEY_USAGE_DECRYPT, &id) != PSA_SUCCESS) return false;
    const psa_status_t status = psa_aead_decrypt(id, PSA_ALG_GCM, packet, PAIRING_NONCE_BYTES,
        request_aad, sizeof(request_aad) - 1, packet + PAIRING_NONCE_BYTES, size - PAIRING_NONCE_BYTES,
        out, capacity, written);
    psa_destroy_key(id);
    if (status != PSA_SUCCESS) pairing_wipe(out, capacity);
    return status == PSA_SUCCESS;
}

bool pairing_encrypt_reply(const uint8_t key[PAIRING_KEY_BYTES], const uint8_t request_nonce[PAIRING_NONCE_BYTES],
                           uint8_t *out, size_t capacity, size_t *written)
{
    if (capacity < PAIRING_OVERHEAD + 2) return false;
    uint8_t aad[sizeof(reply_aad) - 1 + PAIRING_NONCE_BYTES];
    memcpy(aad, reply_aad, sizeof(reply_aad) - 1);
    memcpy(aad + sizeof(reply_aad) - 1, request_nonce, PAIRING_NONCE_BYTES);
    do { esp_fill_random(out, PAIRING_NONCE_BYTES); }
    while (memcmp(out, request_nonce, PAIRING_NONCE_BYTES) == 0);
    psa_key_id_t id = 0;
    if (import_key(key, PSA_KEY_USAGE_ENCRYPT, &id) != PSA_SUCCESS) return false;
    size_t encrypted = 0;
    const psa_status_t status = psa_aead_encrypt(id, PSA_ALG_GCM, out, PAIRING_NONCE_BYTES,
        aad, sizeof(aad), (const uint8_t *)"ok", 2, out + PAIRING_NONCE_BYTES,
        capacity - PAIRING_NONCE_BYTES, &encrypted);
    psa_destroy_key(id);
    *written = PAIRING_NONCE_BYTES + encrypted;
    return status == PSA_SUCCESS;
}

bool pairing_ap_password(const uint8_t key[PAIRING_KEY_BYTES], char out[PAIRING_AP_PASSWORD_BYTES])
{
    static const uint8_t domain[] = "bansayo.sensor.setup.v2.ap";
    uint8_t input[sizeof(domain) - 1 + PAIRING_KEY_BYTES];
    uint8_t hash[32];
    size_t written = 0;
    memcpy(input, domain, sizeof(domain) - 1);
    memcpy(input + sizeof(domain) - 1, key, PAIRING_KEY_BYTES);
    const psa_status_t init = psa_crypto_init();
    const psa_status_t status = init == PSA_SUCCESS
        ? psa_hash_compute(PSA_ALG_SHA_256, input, sizeof(input), hash, sizeof(hash), &written) : init;
    pairing_wipe(input, sizeof(input));
    if (status != PSA_SUCCESS || written != sizeof(hash)) {
        pairing_wipe(hash, sizeof(hash));
        return false;
    }
    for (size_t i = 0; i < (PAIRING_AP_PASSWORD_BYTES - 1) / 2; ++i)
        snprintf(out + 2*i, 3, "%02x", (unsigned)hash[i]);
    pairing_wipe(hash, sizeof(hash));
    return true;
}
