// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

/// @title VexaWallet public multi-token price oracle
/// @notice Publishes externally verified token prices denominated in USDT.
/// @dev Prices use 8 decimals. This contract does not create liquidity or
///      guarantee redemption. Only explicitly authorized reporters can update.
contract VexaPriceOracle {
    struct PriceData {
        int256 answer;
        uint256 updatedAt;
        uint80 roundId;
        uint16 sourceCount;
        bytes32 sourceDigest;
        uint8 classification; // 1 = independently corroborated market; 2 = operator quote
    }

    address public owner;
    uint8 public constant decimals = 8;
    uint256 public maxPriceAge = 30 minutes;
    uint16 public minimumSources = 2;
    bool public paused;

    mapping(address => bool) public reporters;
    mapping(address => PriceData) private prices;
    // Operator quotes are stored separately so they can never overwrite a verified market observation.
    mapping(address => PriceData) private operatorQuotes;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ReporterUpdated(address indexed reporter, bool enabled);
    event PriceUpdated(address indexed token, uint80 indexed roundId, int256 answer,
        uint256 updatedAt, uint16 sourceCount, bytes32 sourceDigest);
    event OperatorQuoteUpdated(address indexed token, uint80 indexed roundId, int256 answer,
        uint256 updatedAt, bytes32 sourceDigest);
    event PriceInvalidated(address indexed token, uint80 indexed roundId);
    event PauseUpdated(bool paused);
    event OraclePolicyUpdated(uint256 maxPriceAge, uint16 minimumSources);

    modifier onlyOwner() {
        require(msg.sender == owner, "VEXA: not owner");
        _;
    }

    modifier onlyReporter() {
        require(reporters[msg.sender], "VEXA: not reporter");
        _;
    }

    constructor(address initialOwner) {
        require(initialOwner != address(0), "VEXA: zero owner");
        owner = initialOwner;
        emit OwnershipTransferred(address(0), initialOwner);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "VEXA: zero owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function setReporter(address reporter, bool enabled) external onlyOwner {
        require(reporter != address(0), "VEXA: zero reporter");
        reporters[reporter] = enabled;
        emit ReporterUpdated(reporter, enabled);
    }

    function setPaused(bool value) external onlyOwner {
        paused = value;
        emit PauseUpdated(value);
    }

    function setPolicy(uint256 newMaxPriceAge, uint16 newMinimumSources) external onlyOwner {
        require(newMaxPriceAge >= 60 && newMaxPriceAge <= 1 days, "VEXA: invalid max age");
        require(newMinimumSources >= 2 && newMinimumSources <= 20, "VEXA: invalid source count");
        maxPriceAge = newMaxPriceAge;
        minimumSources = newMinimumSources;
        emit OraclePolicyUpdated(newMaxPriceAge, newMinimumSources);
    }

    /// @notice Publish a validated USDT-denominated price for a TRC-20 token.
    /// @param token Exact token contract address on this chain.
    /// @param price Price in USDT, scaled by 1e8.
    /// @param observedAt Timestamp of the underlying market observation.
    /// @param sourceCount Number of independent sources supporting the quote.
    /// @param sourceDigest Hash of canonical source/pool provenance metadata.
    function updatePrice(address token, uint256 price, uint256 observedAt,
        uint16 sourceCount, bytes32 sourceDigest) external onlyReporter {
        require(!paused, "VEXA: paused");
        require(token != address(0), "VEXA: zero token");
        require(price > 0 && price <= uint256(type(int256).max), "VEXA: invalid price");
        require(observedAt <= block.timestamp, "VEXA: future observation");
        require(block.timestamp - observedAt <= maxPriceAge, "VEXA: stale observation");
        require(sourceCount >= minimumSources, "VEXA: insufficient sources");
        require(sourceDigest != bytes32(0), "VEXA: missing provenance");

        require(token.code.length > 0, "VEXA: token has no code");
        PriceData storage previous = prices[token];
        require(observedAt > previous.updatedAt, "VEXA: observation not newer");
        require(previous.roundId < type(uint80).max, "VEXA: round overflow");
        uint80 nextRound = previous.roundId + 1;
        prices[token] = PriceData({
            answer: int256(price),
            updatedAt: observedAt,
            roundId: nextRound,
            sourceCount: sourceCount,
            sourceDigest: sourceDigest,
            classification: 1
        });
        emit PriceUpdated(token, nextRound, int256(price), observedAt, sourceCount, sourceDigest);
    }

    /// @notice Publish an explicitly operator-configured quote, not a market observation.
    /// @dev This method deliberately does not satisfy or bypass the market-source policy.
    ///      Consumers must display classification=2 as an operator quote, never as
    ///      independently verified market pricing or redeemable USDT.
    function updateOperatorQuote(address token, uint256 price, uint256 observedAt,
        bytes32 quoteDigest) external onlyReporter {
        require(!paused, "VEXA: paused");
        require(token != address(0), "VEXA: zero token");
        require(price > 0 && price <= uint256(type(int256).max), "VEXA: invalid price");
        require(observedAt <= block.timestamp, "VEXA: future quote");
        require(block.timestamp - observedAt <= maxPriceAge, "VEXA: stale quote");
        require(quoteDigest != bytes32(0), "VEXA: missing quote provenance");
        require(token.code.length > 0, "VEXA: token has no code");

        PriceData storage previous = operatorQuotes[token];
        require(observedAt > previous.updatedAt, "VEXA: quote not newer");
        require(previous.roundId < type(uint80).max, "VEXA: round overflow");
        uint80 nextRound = previous.roundId + 1;
        operatorQuotes[token] = PriceData({
            answer: int256(price),
            updatedAt: observedAt,
            roundId: nextRound,
            sourceCount: 0,
            sourceDigest: quoteDigest,
            classification: 2
        });
        emit OperatorQuoteUpdated(token, nextRound, int256(price), observedAt, quoteDigest);
    }

    /// @notice Returns 1 when a verified market observation exists, otherwise 0.
    /// Operator quotes are deliberately queried through getOperatorQuote and never
    /// masquerade as a verified market price through the standard price interface.
    function getPriceClassification(address token) external view returns (uint8) {
        return prices[token].classification;
    }

    function getOperatorQuote(address token)
        external view
        returns (int256 answer, uint256 updatedAt, uint80 roundId, bytes32 quoteDigest, bool stale) {
        PriceData memory data = operatorQuotes[token];
        stale = data.updatedAt == 0 || data.answer <= 0 ||
            block.timestamp - data.updatedAt > maxPriceAge;
        return (data.answer, data.updatedAt, data.roundId, data.sourceDigest, stale);
    }

    function invalidatePrice(address token) external onlyReporter {
        require(token != address(0), "VEXA: zero token");
        PriceData storage current = prices[token];
        current.answer = 0;
        current.updatedAt = block.timestamp;
        current.roundId += 1;
        current.sourceCount = 0;
        current.sourceDigest = bytes32(0);
        emit PriceInvalidated(token, current.roundId);
    }

    function getPrice(address token)
        external view
        returns (int256 answer, uint256 updatedAt, uint16 sourceCount,
            bytes32 sourceDigest, bool stale) {
        PriceData memory data = prices[token];
        stale = data.updatedAt == 0 || data.answer <= 0 ||
            block.timestamp - data.updatedAt > maxPriceAge;
        return (data.answer, data.updatedAt, data.sourceCount, data.sourceDigest, stale);
    }

    /// @notice Aggregator-shaped read interface for external integrations.
    /// @dev The answer is USDT per token, scaled by 1e8.
    function latestRoundData(address token)
        external view
        returns (uint80 roundId, int256 answer, uint256 startedAt,
            uint256 updatedAt, uint80 answeredInRound) {
        PriceData memory data = prices[token];
        require(data.updatedAt != 0, "VEXA: no price");
        require(block.timestamp - data.updatedAt <= maxPriceAge, "VEXA: stale price");
        require(data.answer > 0, "VEXA: invalidated");
        return (data.roundId, data.answer, data.updatedAt, data.updatedAt, data.roundId);
    }
}
