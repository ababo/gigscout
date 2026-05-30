{
    type = "ollama",
    url = "http://localhost:11434",
    request = {
        model = "bge-m3",
        options = {
            num_ctx = 8192,
        }
    },
    prompt_template = import "embedder.txt",
    target = "jobs",
    embedding_field = "embedding_1024",
    poll_interval_ms = 5000,
}
