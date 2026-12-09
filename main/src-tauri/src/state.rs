
use std::sync::Mutex;

use zeroize::Zeroizing;

use crate::commands::wallet::WalletInfo;

pub struct Session {
    pub wallet: WalletInfo,
    pub mnemonic: Zeroizing<String>,
}

#[derive(Default)]
pub struct WalletState {
    pub session: Option<Session>,
    pub dek: Option<Zeroizing<[u8; 32]>>,
    pub generation: u64,
}

#[derive(Default)]
pub struct AppState {
    pub inner: Mutex<WalletState>,
}
