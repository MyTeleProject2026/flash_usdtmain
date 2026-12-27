// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

/// @notice Minimal TRC-20 interface used by the permissionless VexaSwap AMM.
interface IVexaSwapTRC20 {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address recipient, uint256 amount) external returns (bool);
    function transferFrom(address sender, address recipient, uint256 amount) external returns (bool);
}

library VexaSwapSafeTransfer {
    function safeTransfer(address token, address to, uint256 amount) internal {
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSelector(IVexaSwapTRC20.transfer.selector, to, amount)
        );
        require(success && (data.length == 0 || abi.decode(data, (bool))), "VexaSwap: TRANSFER_FAILED");
    }

    function safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSelector(IVexaSwapTRC20.transferFrom.selector, from, to, amount)
        );
        require(success && (data.length == 0 || abi.decode(data, (bool))), "VexaSwap: TRANSFER_FROM_FAILED");
    }
}

/// @notice Permissionless constant-product pool. Reserves, not operator-entered
/// prices, determine the pool's executable spot price. A pool is not a promise
/// that either asset is redeemable outside the assets actually held by it.
contract VexaSwapPool {
    using VexaSwapSafeTransfer for address;

    string public constant name = "VexaSwap Liquidity Share";
    string public constant symbol = "VEXA-LP";
    uint8 public constant decimals = 18;
    uint256 public constant MINIMUM_LIQUIDITY = 1000;
    uint256 public constant FEE_NUMERATOR = 9970;
    uint256 public constant FEE_DENOMINATOR = 10000;

    address public factory;
    address public token0;
    address public token1;
    uint112 private reserve0;
    uint112 private reserve1;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 private unlocked = 1;

    struct SwapState {
        bool zeroForOne;
        uint256 reserveIn;
        uint256 reserveOut;
        uint256 beforeIn;
        uint256 actualIn;
        uint256 amountInWithFee;
        address tokenOut;
        uint256 beforeOut;
        uint256 actualOut;
    }

    struct WithdrawalState {
        uint256 amount0ToSend;
        uint256 amount1ToSend;
        uint256 recipientBefore0;
        uint256 recipientBefore1;
        uint256 poolBefore0;
        uint256 poolBefore1;
        uint256 poolAfter0;
        uint256 poolAfter1;
        uint256 actualAmount0;
        uint256 actualAmount1;
    }

    event Approval(address indexed owner, address indexed spender, uint256 value);
    event Transfer(address indexed from, address indexed to, uint256 value);
    event LiquidityAdded(address indexed provider, uint256 amount0, uint256 amount1, uint256 liquidity, address indexed recipient);
    event LiquidityRemoved(address indexed provider, uint256 amount0, uint256 amount1, uint256 liquidity, address indexed recipient);
    event Swap(address indexed trader, address indexed tokenIn, uint256 amountIn, address indexed tokenOut, uint256 amountOut, address recipient);
    event Sync(uint112 reserve0, uint112 reserve1);

    modifier lock() {
        require(unlocked == 1, "VexaSwap: LOCKED");
        unlocked = 0;
        _;
        unlocked = 1;
    }

    constructor(address asset0, address asset1) {
        require(asset0 != address(0) && asset1 != address(0) && asset0 != asset1, "VexaSwap: INVALID_TOKENS");
        factory = msg.sender;
        token0 = asset0;
        token1 = asset1;
    }

    function getReserves() external view returns (uint112, uint112) {
        return (reserve0, reserve1);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        require(spender != address(0), "VexaSwap: ZERO_SPENDER");
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address recipient, uint256 value) external returns (bool) {
        _transferLP(msg.sender, recipient, value);
        return true;
    }

    function transferFrom(address sender, address recipient, uint256 value) external returns (bool) {
        uint256 permitted = allowance[sender][msg.sender];
        if (permitted != type(uint256).max) {
            require(permitted >= value, "VexaSwap: LP_ALLOWANCE");
            allowance[sender][msg.sender] = permitted - value;
            emit Approval(sender, msg.sender, permitted - value);
        }
        _transferLP(sender, recipient, value);
        return true;
    }

    function addLiquidity(
        uint256 amount0Desired,
        uint256 amount1Desired,
        uint256 minLiquidity,
        address recipient
    ) external lock returns (uint256 amount0, uint256 amount1, uint256 liquidity) {
        require(recipient != address(0), "VexaSwap: ZERO_RECIPIENT");
        require(amount0Desired > 0 && amount1Desired > 0, "VexaSwap: ZERO_DEPOSIT");
        require(amount0Desired <= type(uint112).max && amount1Desired <= type(uint112).max, "VexaSwap: DEPOSIT_TOO_LARGE");

        uint256 amount0ToTransfer = amount0Desired;
        uint256 amount1ToTransfer = amount1Desired;
        if (totalSupply > 0) {
            require(reserve0 > 0 && reserve1 > 0, "VexaSwap: INVALID_RESERVES");
            uint256 amount1Optimal = amount0Desired * reserve1 / reserve0;
            if (amount1Optimal <= amount1Desired) {
                amount1ToTransfer = amount1Optimal;
            } else {
                amount0ToTransfer = amount1Desired * reserve0 / reserve1;
            }
        }

        uint256 before0 = IVexaSwapTRC20(token0).balanceOf(address(this));
        uint256 before1 = IVexaSwapTRC20(token1).balanceOf(address(this));
        token0.safeTransferFrom(msg.sender, address(this), amount0ToTransfer);
        token1.safeTransferFrom(msg.sender, address(this), amount1ToTransfer);
        amount0 = IVexaSwapTRC20(token0).balanceOf(address(this)) - before0;
        amount1 = IVexaSwapTRC20(token1).balanceOf(address(this)) - before1;
        require(amount0 > 0 && amount1 > 0, "VexaSwap: ZERO_RECEIVED");

        require(amount0 <= type(uint112).max && amount1 <= type(uint112).max, "VexaSwap: DEPOSIT_TOO_LARGE");
        if (totalSupply == 0) {
            liquidity = _sqrt(amount0 * amount1);
            require(liquidity > MINIMUM_LIQUIDITY, "VexaSwap: INSUFFICIENT_INITIAL_LIQUIDITY");
            _mint(address(0), MINIMUM_LIQUIDITY);
            liquidity -= MINIMUM_LIQUIDITY;
        } else {
            uint256 liquidity0 = amount0 * totalSupply / reserve0;
            uint256 liquidity1 = amount1 * totalSupply / reserve1;
            liquidity = liquidity0 < liquidity1 ? liquidity0 : liquidity1;
            require(liquidity > 0, "VexaSwap: INSUFFICIENT_LIQUIDITY_MINTED");

            // Mint only against the reserve-ratio amounts represented by the
            // LP shares. Return any rounding or transfer-tax imbalance instead
            // of silently donating excess assets to existing liquidity providers.
            uint256 used0 = liquidity * reserve0 / totalSupply;
            uint256 used1 = liquidity * reserve1 / totalSupply;
            require(used0 > 0 && used1 > 0 && used0 <= amount0 && used1 <= amount1, "VexaSwap: INVALID_DEPOSIT_RATIO");
            if (amount0 > used0) token0.safeTransfer(msg.sender, amount0 - used0);
            if (amount1 > used1) token1.safeTransfer(msg.sender, amount1 - used1);
            require(
                IVexaSwapTRC20(token0).balanceOf(address(this)) == before0 + used0 &&
                IVexaSwapTRC20(token1).balanceOf(address(this)) == before1 + used1,
                "VexaSwap: NON_STANDARD_REFUND"
            );
            amount0 = used0;
            amount1 = used1;
        }
        require(liquidity > 0 && liquidity >= minLiquidity, "VexaSwap: INSUFFICIENT_LIQUIDITY_MINTED");
        _mint(recipient, liquidity);
        _updateReserves();
        emit LiquidityAdded(msg.sender, amount0, amount1, liquidity, recipient);
    }

    function removeLiquidity(
        uint256 liquidity,
        uint256 minAmount0,
        uint256 minAmount1,
        address recipient
    ) external lock returns (uint256, uint256) {
        require(recipient != address(0) && recipient != address(this), "VexaSwap: INVALID_RECIPIENT");
        require(liquidity > 0 && totalSupply > 0, "VexaSwap: ZERO_LIQUIDITY");

        WithdrawalState memory state;
        state.amount0ToSend = liquidity * reserve0 / totalSupply;
        state.amount1ToSend = liquidity * reserve1 / totalSupply;
        require(state.amount0ToSend > 0 && state.amount1ToSend > 0, "VexaSwap: INSUFFICIENT_OUTPUT");
        _burn(msg.sender, liquidity);

        state.recipientBefore0 = IVexaSwapTRC20(token0).balanceOf(recipient);
        state.recipientBefore1 = IVexaSwapTRC20(token1).balanceOf(recipient);
        state.poolBefore0 = IVexaSwapTRC20(token0).balanceOf(address(this));
        state.poolBefore1 = IVexaSwapTRC20(token1).balanceOf(address(this));
        token0.safeTransfer(recipient, state.amount0ToSend);
        token1.safeTransfer(recipient, state.amount1ToSend);

        state.actualAmount0 = IVexaSwapTRC20(token0).balanceOf(recipient) - state.recipientBefore0;
        state.actualAmount1 = IVexaSwapTRC20(token1).balanceOf(recipient) - state.recipientBefore1;
        require(state.actualAmount0 >= minAmount0 && state.actualAmount1 >= minAmount1, "VexaSwap: SLIPPAGE");
        state.poolAfter0 = IVexaSwapTRC20(token0).balanceOf(address(this));
        state.poolAfter1 = IVexaSwapTRC20(token1).balanceOf(address(this));
        require(
            state.poolBefore0 >= state.poolAfter0 &&
            state.poolBefore1 >= state.poolAfter1 &&
            state.poolBefore0 - state.poolAfter0 == state.amount0ToSend &&
            state.poolBefore1 - state.poolAfter1 == state.amount1ToSend,
            "VexaSwap: NON_STANDARD_OUTPUT_TRANSFER"
        );
        _updateReserves();
        emit LiquidityRemoved(msg.sender, state.actualAmount0, state.actualAmount1, liquidity, recipient);
        return (state.actualAmount0, state.actualAmount1);
    }

    function swapExactInput(
        address tokenIn,
        uint256 amountIn,
        uint256 minAmountOut,
        address recipient
    ) external lock returns (uint256 amountOut) {
        require(recipient != address(0) && recipient != address(this), "VexaSwap: INVALID_RECIPIENT");
        require(amountIn > 0, "VexaSwap: ZERO_INPUT");
        SwapState memory state;
        state.zeroForOne = tokenIn == token0;
        require(state.zeroForOne || tokenIn == token1, "VexaSwap: INVALID_INPUT_TOKEN");
        state.reserveIn = state.zeroForOne ? reserve0 : reserve1;
        state.reserveOut = state.zeroForOne ? reserve1 : reserve0;
        require(state.reserveIn > 0 && state.reserveOut > 0, "VexaSwap: NO_LIQUIDITY");

        state.beforeIn = IVexaSwapTRC20(tokenIn).balanceOf(address(this));
        tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);
        state.actualIn = IVexaSwapTRC20(tokenIn).balanceOf(address(this)) - state.beforeIn;
        require(state.actualIn > 0, "VexaSwap: ZERO_RECEIVED");
        require(state.actualIn <= type(uint112).max, "VexaSwap: INPUT_TOO_LARGE");
        state.amountInWithFee = state.actualIn * FEE_NUMERATOR;
        amountOut = state.amountInWithFee * state.reserveOut /
            (state.reserveIn * FEE_DENOMINATOR + state.amountInWithFee);
        require(amountOut > 0 && amountOut >= minAmountOut && amountOut < state.reserveOut, "VexaSwap: SLIPPAGE_OR_LIQUIDITY");

        state.tokenOut = state.zeroForOne ? token1 : token0;
        state.beforeOut = IVexaSwapTRC20(state.tokenOut).balanceOf(recipient);
        state.tokenOut.safeTransfer(recipient, amountOut);
        state.actualOut = IVexaSwapTRC20(state.tokenOut).balanceOf(recipient) - state.beforeOut;
        require(state.actualOut >= minAmountOut, "VexaSwap: OUTPUT_TRANSFER_TAX");
        _updateReserves();
        emit Swap(msg.sender, tokenIn, state.actualIn, state.tokenOut, state.actualOut, recipient);
        return state.actualOut;
    }

    function getAmountOut(address tokenIn, uint256 amountIn) external view returns (uint256) {
        require(tokenIn == token0 || tokenIn == token1, "VexaSwap: INVALID_INPUT_TOKEN");
        require(amountIn > 0, "VexaSwap: ZERO_INPUT");
        bool zeroForOne = tokenIn == token0;
        uint256 reserveIn = zeroForOne ? reserve0 : reserve1;
        uint256 reserveOut = zeroForOne ? reserve1 : reserve0;
        require(reserveIn > 0 && reserveOut > 0, "VexaSwap: NO_LIQUIDITY");
        uint256 amountInWithFee = amountIn * FEE_NUMERATOR;
        return amountInWithFee * reserveOut /
            (reserveIn * FEE_DENOMINATOR + amountInWithFee);
    }

    function _updateReserves() private {
        uint256 balance0 = IVexaSwapTRC20(token0).balanceOf(address(this));
        uint256 balance1 = IVexaSwapTRC20(token1).balanceOf(address(this));
        require(balance0 <= type(uint112).max && balance1 <= type(uint112).max, "VexaSwap: RESERVE_OVERFLOW");
        reserve0 = uint112(balance0);
        reserve1 = uint112(balance1);
        emit Sync(reserve0, reserve1);
    }

    function _transferLP(address from, address to, uint256 value) private {
        require(to != address(0) && to != address(this), "VexaSwap: INVALID_LP_RECIPIENT");
        require(balanceOf[from] >= value, "VexaSwap: LP_BALANCE");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }

    function _mint(address to, uint256 value) private {
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function _burn(address from, uint256 value) private {
        require(balanceOf[from] >= value, "VexaSwap: LP_BALANCE");
        balanceOf[from] -= value;
        totalSupply -= value;
        emit Transfer(from, address(0), value);
    }

    function _sqrt(uint256 value) private pure returns (uint256 result) {
        if (value == 0) return 0;
        result = value;
        uint256 x = value / 2 + 1;
        while (x < result) {
            result = x;
            x = (value / x + x) / 2;
        }
    }
}

/// @notice Permissionless factory for token/token pools. No privileged mint,
/// reserve editing, or operator-set exchange rate exists in this contract.
contract VexaSwapFactory {
    mapping(address => mapping(address => address)) public getPool;
    address[] public allPools;

    event PoolCreated(address indexed token0, address indexed token1, address pool, uint256 poolCount);

    function allPoolsLength() external view returns (uint256) {
        return allPools.length;
    }

    function createPool(address tokenA, address tokenB) external returns (address pool) {
        require(tokenA != address(0) && tokenB != address(0) && tokenA != tokenB, "VexaSwap: INVALID_TOKENS");
        (address token0, address token1) = uint160(tokenA) < uint160(tokenB) ? (tokenA, tokenB) : (tokenB, tokenA);
        require(getPool[token0][token1] == address(0), "VexaSwap: POOL_EXISTS");
        pool = address(new VexaSwapPool(token0, token1));
        getPool[token0][token1] = pool;
        getPool[token1][token0] = pool;
        allPools.push(pool);
        emit PoolCreated(token0, token1, pool, allPools.length);
    }
}


interface IVexaSwapFactoryRouter {
    function getPool(address tokenA, address tokenB) external view returns (address);
}

interface IVexaSwapPoolRouter {
    function getAmountOut(address tokenIn, uint256 amountIn) external view returns (uint256);
    function swapExactInput(address tokenIn, uint256 amountIn, uint256 minAmountOut, address recipient) external returns (uint256);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

/// @notice Stateless multi-hop router. Users approve this router for the exact
/// input amount; it grants each pool only the exact amount needed for that hop.
contract VexaSwapRouter {
    using VexaSwapSafeTransfer for address;

    address public factory;
    uint256 private unlocked = 1;

    modifier lock() {
        require(unlocked == 1, "VexaSwap: ROUTER_LOCKED");
        unlocked = 0;
        _;
        unlocked = 1;
    }

    constructor(address factoryAddress) {
        require(factoryAddress != address(0), "VexaSwap: ZERO_FACTORY");
        factory = factoryAddress;
    }

    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory amounts) {
        require(path.length >= 2 && path.length <= 5, "VexaSwap: INVALID_PATH");
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i = 0; i + 1 < path.length; i++) {
            address pool = IVexaSwapFactoryRouter(factory).getPool(path[i], path[i + 1]);
            require(pool != address(0), "VexaSwap: POOL_NOT_FOUND");
            amounts[i + 1] = IVexaSwapPoolRouter(pool).getAmountOut(path[i], amounts[i]);
        }
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 minAmountOut,
        address[] calldata path,
        address recipient,
        uint256 deadline
    ) external lock returns (uint256 amountOut) {
        require(block.timestamp <= deadline, "VexaSwap: EXPIRED");
        require(path.length >= 2 && path.length <= 5, "VexaSwap: INVALID_PATH");
        require(recipient != address(0) && recipient != address(this), "VexaSwap: INVALID_RECIPIENT");
        require(amountIn > 0, "VexaSwap: ZERO_INPUT");

        uint256 beforeInput = IVexaSwapTRC20(path[0]).balanceOf(address(this));
        path[0].safeTransferFrom(msg.sender, address(this), amountIn);
        uint256 currentAmount = IVexaSwapTRC20(path[0]).balanceOf(address(this)) - beforeInput;
        require(currentAmount > 0, "VexaSwap: ZERO_RECEIVED");

        for (uint256 i = 0; i + 1 < path.length; i++) {
            address pool = IVexaSwapFactoryRouter(factory).getPool(path[i], path[i + 1]);
            require(pool != address(0), "VexaSwap: POOL_NOT_FOUND");
            _approveExact(path[i], pool, currentAmount);
            address hopRecipient = i + 2 == path.length ? recipient : address(this);
            uint256 hopMinimum = i + 2 == path.length ? minAmountOut : 0;
            currentAmount = IVexaSwapPoolRouter(pool).swapExactInput(
                path[i], currentAmount, hopMinimum, hopRecipient
            );
            _approveExact(path[i], pool, 0);
        }
        require(currentAmount >= minAmountOut, "VexaSwap: SLIPPAGE");
        amountOut = currentAmount;
    }

    function _approveExact(address token, address spender, uint256 amount) private {
        (bool resetSuccess, bytes memory resetData) = token.call(
            abi.encodeWithSignature("approve(address,uint256)", spender, 0)
        );
        require(resetSuccess && (resetData.length == 0 || abi.decode(resetData, (bool))), "VexaSwap: APPROVE_RESET_FAILED");
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSignature("approve(address,uint256)", spender, amount)
        );
        require(success && (data.length == 0 || abi.decode(data, (bool))), "VexaSwap: APPROVE_FAILED");
    }
}

