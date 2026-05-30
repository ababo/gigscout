{
    type = "ollama",
    url = "http://localhost:11434",
    request = {
        model = "qwen3.5:4b",
        stream = false,
        think = false,
        options = {
            temperature = 0,
            seed = 42,
            num_ctx = 16384,
        }
    },
    prompt_template = import "scorer.txt",
    target = "jobs",
    poll_interval_ms = 5000,
}
