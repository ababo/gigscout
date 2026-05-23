use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error as DeError};
use std::fmt;
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Fingerprint(u64);

impl Fingerprint {
    pub fn as_u64(self) -> u64 {
        self.0
    }

    pub fn as_i64(self) -> i64 {
        self.0 as i64
    }

    pub fn from_i64(value: i64) -> Self {
        Self(value as u64)
    }
}

impl FromStr for Fingerprint {
    type Err = std::num::ParseIntError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        value.parse().map(Self)
    }
}

impl fmt::Display for Fingerprint {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}", self.0)
    }
}

impl Serialize for Fingerprint {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0.to_string())
    }
}

impl<'de> Deserialize<'de> for Fingerprint {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Repr {
            String(String),
            U64(u64),
        }

        match Repr::deserialize(deserializer)? {
            Repr::String(value) => value.parse().map(Self).map_err(D::Error::custom),
            Repr::U64(value) => Ok(Self(value)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Params {
        fingerprint: Fingerprint,
    }

    #[test]
    fn serializes_as_string() {
        let value = serde_json::to_string(&Fingerprint(14111864485450923894)).unwrap();
        assert_eq!(value, "\"14111864485450923894\"");
    }

    #[test]
    fn deserializes_string_and_number() {
        let params: Params =
            serde_json::from_str(r#"{"fingerprint":"14111864485450923894"}"#).unwrap();
        assert_eq!(params.fingerprint.as_u64(), 14111864485450923894);

        let params: Params =
            serde_json::from_str(r#"{"fingerprint":14111864485450923894}"#).unwrap();
        assert_eq!(params.fingerprint.as_u64(), 14111864485450923894);
    }
}
