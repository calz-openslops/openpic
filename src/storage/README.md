# storage

`StorageDriver` interface and `LocalDiskDriver` implementation. Writes are
atomic; keys are validated so they cannot escape `DATA_DIR`. S3 can be added
later behind the same interface.
