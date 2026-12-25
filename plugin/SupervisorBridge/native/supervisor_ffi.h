uint32_t sv_ffi_version(void);
int32_t sv_encode_chunk_payload(const uint8_t *world_ptr, size_t world_len, int32_t cx, int32_t cz, const uint16_t *ids_ptr, const int16_t *ys_ptr, const uint8_t *ds_ptr, const uint8_t *pal_blob_ptr, size_t pal_blob_len, uint16_t pal_count, uint8_t *out_ptr, size_t out_cap);
int32_t sv_wrap_svb1_header(uint8_t opcode, uint8_t flags, const uint8_t *body_ptr, size_t body_len, uint8_t *out_ptr, size_t out_cap);
int32_t sv_extract_skin_face(const uint8_t *skin_ptr, size_t skin_len, uint8_t *out_ptr, size_t out_cap);
int32_t sv_pack_ws_frame(uint8_t opcode, const uint8_t *payload_ptr, size_t payload_len, uint32_t mask_key, uint8_t *out_ptr, size_t out_cap);
