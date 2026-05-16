use jsonrpsee::RpcModule;

pub fn module() -> RpcModule<()> {
    RpcModule::new(())
}
